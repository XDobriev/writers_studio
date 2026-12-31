import { useState, useCallback, useEffect, useLayoutEffect, useContext, useDeferredValue, useMemo, useRef, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from './Icon';
import { ChapterCharacterPicker } from './ChapterCharacterPicker';
import { ConfirmDialog } from './ConfirmDialog';
import { noteDeleteQuestion, type Note, type NoteKind } from '../lib/notes';
import { useNoteMutations } from '../lib/useNoteMutations';
import { invalidateChapterCharacterLinks, useNotes, useChapterMembers, useCharacters, useChapters, useLocations, useRelationships } from '../lib/queries';
import { useRelationshipHistory } from '../lib/useRelationshipHistory';
import { chapterRelationPairs } from '../lib/chapterRelations';
import { mentionedLocationIds } from '../lib/locationMentions';
import { htmlToText } from '../lib/htmlUtils';
import { TYPE_GLYPHS } from '../lib/locations';
import { DemoCastContext } from '../lib/demoCast';
import { characterFill, getCharacterColor, removePovCharacter, setChapterMember, setPovCharacter } from '../lib/pov';
import type { ChapterMemberRow } from '../lib/crossrefs';
import { onTablistKeyDown } from '../lib/tablistKeys';
import { ROLE_LABELS, displayQuote, type Character } from '../lib/characters';
import { characterLabel } from '../lib/characterNames';

const VersionsPanel = lazy(() => import('./VersionsPanel').then(m => ({ default: m.VersionsPanel })));
const OtherChapterPanel = lazy(() => import('./OtherChapterPanel').then(m => ({ default: m.OtherChapterPanel })));
import { useErrorState } from '../lib/useErrorState';
import { useAutoResize } from '../lib/useAutoResize';
import { useKeptDraft } from '../lib/keptDraft';
import { isFocusLost, keepTypingFocus, returnToText, typingCursor, useFocusAfterDelete, useHoldFocusWhileDisabled } from '../lib/useModalFocus';
import { ErrorBanner } from './ErrorBanner';
import { failedToLoad, toUserMessage } from '../lib/errors';
import { formatDay } from '../lib/dates';
import { NOT_LOADED_OFFLINE } from '../lib/useOnlineStatus';
import type { RestoreHold } from '../lib/useChapterAutosave';

/** Нажатие мышью не уводит курсор из текста. */
const keepTextFocus = (e: { preventDefault: () => void }) => e.preventDefault();

function ChapterCharacterName({ member, label }: { member: ChapterMemberRow; label: string }) {
  const name = member.characters?.name || 'Без имени';
  const initials = name.trim().split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase();
  return (
    <>
      <span aria-hidden="true" className="rp-member-av" style={{ background: characterFill(getCharacterColor(member.characters?.position ?? 0)) }}>
        {member.characters?.avatar_url
          ? <img src={member.characters.avatar_url} alt="" loading="lazy" decoding="async" className="rp-member-img" />
          : initials}
      </span>
      <span className="rp-member-name">{label}</span>
    </>
  );
}

const NEW_NOTE = { open: false, kind: 'idea' as NoteKind, text: '', label: '' };
const isBlankNote = (d: typeof NEW_NOTE) => !d.text.trim();

/** `note` — какой заметку начали править: цвет своего типа не должен теряться, а текст сверяется
 *  с сервером при сохранении (foreignText.ts). */
const NO_EDIT = { note: null as Note | null, kind: 'idea' as NoteKind, text: '', label: '' };
const isUnchangedNote = (d: typeof NO_EDIT) =>
  !d.note || (d.text === d.note.text && d.kind === d.note.kind && d.label === (d.note.custom_label ?? ''));

type CharacterLinkAction = 'setPov' | 'clearPov' | 'attach' | 'detach';

interface RightPanelProps {
  bookId?: string;
  chapterId?: string;
  chapterTitle?: string;
  userId?: string;
  currentContent?: string;
  isPro?: boolean;
  onRestoreContent?: (content: string) => void;
  onBeforeRestore?: () => Promise<RestoreHold | void>;
  onRebase?: (chapterId: string, updatedAt: string, words?: number) => void;
  /** Номер нажатия Alt+N: каждое новое число переключает панель на заметки, открывает форму и ставит в неё курсор, 0 — запроса нет. */
  noteRequest?: number;
  onNoteFormClose?: () => void;
  /** В демо нет реального аккаунта — createNote() бросает 'not authenticated'
   *  прямо в ErrorBanner. Вместо формы, обречённой на ошибку, уводим на регистрацию. */
  demo?: boolean;
  /** Внешний фокус персонажа из редактора по клику/Alt+клику на упоминание */
  focusedCharacterId?: string | null;
  /** Временная метка фокуса, чтобы повторный клик по тому же персонажу переоткрывал досье */
  focusedCharacterTs?: number;
  /** Открыта ли свободная сцена (черновик) */
  isDraft?: boolean;
  /** ID активного черновика */
  draftId?: string;
}

export function RightPanel({
  bookId,
  chapterId,
  chapterTitle,
  userId,
  currentContent,
  isPro,
  onRestoreContent,
  onBeforeRestore,
  onRebase,
  noteRequest,
  onNoteFormClose,
  demo,
  focusedCharacterId,
  focusedCharacterTs,
  isDraft,
  draftId,
}: RightPanelProps) {
  const navigate = useNavigate();
  // В демо разделы книги закрыты: переход увёл бы на страницу входа.
  const demoCast = useContext(DemoCastContext);
  const openSection = (path: string) => (demoCast ? demoCast.openSection(path) : navigate(path));
  const queryClient = useQueryClient();
  const labels: Record<string, string> = { idea: 'Идея', question: 'Вопрос', todo: 'TODO', important: 'Важно', custom: 'Прочее' };
  const KIND_COLORS: Record<string, string> = {
    idea: 'var(--note-idea)', question: 'var(--note-question)',
    todo: 'var(--note-todo)', important: 'var(--note-important)',
  };
  const KIND_COLORS_SOFT: Record<string, string> = {
    idea: 'var(--note-idea-soft)', question: 'var(--note-question-soft)',
    todo: 'var(--note-todo-soft)', important: 'var(--note-important-soft)',
  };
  const { error: noteError, setError: setNoteError, clearError: clearNoteError, clearFailure: clearNoteFailure } = useErrorState();
  const notesQuery = useNotes(bookId);
  const { data: allNotes = [], isPending: notesPending, fetchStatus: notesFetch, error: notesError, refetch: refetchNotes } = notesQuery;
  const notesFailed = failedToLoad(notesQuery);
  const { onAdd, onUpdate, onDelete: handleDelete, isSaving: saving } = useNoteMutations({ bookId, userId, setError: setNoteError, clearFailure: clearNoteFailure });
  const { data: chapterMembers = [], isPending: membersLoading, error: membersError, fetchStatus: membersFetch } = useChapterMembers(chapterId);
  const { data: charactersData, isFetching: charactersFetching, error: charactersError, fetchStatus: charactersFetch, hasNextPage, fetchNextPage } = useCharacters(bookId);
  const bookCharacters = useMemo(() => charactersData ?? [], [charactersData]);
  // Пока героев не прислали (в том числе читается кэш), «в книге их нет» писать рано.
  const charactersOffline = charactersData === undefined && charactersFetch === 'paused';
  const charactersLoading = charactersFetching || (charactersData === undefined && !charactersError && !charactersOffline);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  // Связи героев главы. В демо хуки отдают учебную книгу из контекста.
  const relationsBook = demo && !demoCast ? undefined : bookId;
  const { data: relationships = [] } = useRelationships(relationsBook);
  const history = useRelationshipHistory(relationsBook, userId, !!relationsBook && !!chapterId);
  const relationshipEvents = useMemo(() => history.data ?? [], [history.data]);
  // Без загруженной истории (первый запуск офлайн) состояние на главу не известно: показываем текущее и не называем его «к концу главы».
  const historyReady = history.data !== undefined;
  const { data: bookChapters = [] } = useChapters(relationsBook);
  const { data: bookLocations = [] } = useLocations(relationsBook);
  // Текст меняется с каждой буквой: места ищем с задержкой, чтобы не тормозить набор.
  const deferredContent = useDeferredValue(currentContent ?? '');
  const chapterPlaces = useMemo(() => {
    if (!chapterId || !bookLocations.length) return [];
    const ids = new Set(mentionedLocationIds(htmlToText(deferredContent), bookLocations));
    return bookLocations.filter((l) => ids.has(l.id));
  }, [chapterId, bookLocations, deferredContent]);
  const currentChapter = useRef(chapterId);
  currentChapter.current = chapterId;
  const povSection = useRef<HTMLElement>(null);
  const sceneSection = useRef<HTMLElement>(null);
  const characterLink = useMutation({
    networkMode: 'offlineFirst', // иначе без сети выбор молча ждёт её, а кнопки не отвечают
    mutationFn: ({ chapter, character, action, previousPovId }: {
      book: string; chapter: string; character: string; action: CharacterLinkAction; previousPovId?: string;
    }) => {
      switch (action) {
        case 'setPov': return setPovCharacter(chapter, character, previousPovId);
        case 'clearPov': return removePovCharacter(chapter, character);
        case 'attach': return setChapterMember(chapter, character, true);
        case 'detach': return setChapterMember(chapter, character, false);
      }
    },
    onSettled: (_, __, { book, chapter }) => invalidateChapterCharacterLinks(queryClient, book, chapter),
  });
  const isCurrentLinkMutation = characterLink.variables?.chapter === chapterId;
  const linksUpdating = isCurrentLinkMutation && characterLink.isPending;
  const canEditLinks = !!chapterId && !!bookId && !!userId && !demo;
  const povMembers = chapterMembers.filter((member) => member.is_pov);
  const sceneMembers = chapterMembers.filter((member) => member.auto_detected || member.manually_added);
  const manualIds = new Set(sceneMembers.filter((member) => member.manually_added).map((member) => member.character_id));
  const addChoices = bookCharacters.filter((character) => !manualIds.has(character.id));
  const relationPairs = useMemo(
    () => (chapterId ? chapterRelationPairs(chapterMembers.map((m) => m.character_id), relationships, relationshipEvents, bookChapters, chapterId) : []),
    [chapterId, chapterMembers, relationships, relationshipEvents, bookChapters],
  );
  // Герои главы могут быть за пределами загруженных страниц картотеки: тёзок ищем среди всех известных.
  const knownCharacters = useMemo(() => [...new Map(
    [...bookCharacters, ...chapterMembers.flatMap((m) => m.characters ?? [])].map((c) => [c.id, c] as const),
  ).values()], [bookCharacters, chapterMembers]);
  const labelFor = (character: Character) => characterLabel(character, knownCharacters);
  const memberLabel = (member?: ChapterMemberRow) => (member?.characters ? labelFor(member.characters) : 'Без имени');
  const loadMore = hasNextPage ? () => { if (!charactersLoading) void fetchNextPage(); } : undefined;
  // Ошибка действия показывается в том блоке, где его выполнили; ошибки загрузки — у списка сцены.
  const actionError = isCurrentLinkMutation ? characterLink.error : null;
  const isPovAction = characterLink.variables?.action === 'setPov' || characterLink.variables?.action === 'clearPov';
  const povError = isPovAction ? actionError : null;
  const sceneError = membersError || charactersError || (isPovAction ? null : actionError);

  function saveCharacterLink(action: CharacterLinkAction, character: string, previousPovId?: string) {
    if (!chapterId || !bookId || !canEditLinks || linksUpdating) return;
    const initiatingControl = document.activeElement;
    characterLink.mutate({ book: bookId, chapter: chapterId, character, action, previousPovId }, {
      onSuccess: () => {
        if (currentChapter.current !== chapterId) return;
        if (action === 'detach' && !sceneMembers.some((member) => member.character_id === character && member.auto_detected)) {
          setSelectedCharId((current) => current === character ? null : current);
        }
        if (action === 'attach' || initiatingControl === document.body) return;
        const section = action === 'detach' ? sceneSection : povSection;
        requestAnimationFrame(() => {
          if (currentChapter.current !== chapterId || !isFocusLost(section.current)) return;
          const chosen = action === 'setPov' && Array.from(section.current?.querySelectorAll<HTMLElement>('[data-pov-character]') ?? [])
            .find((row) => row.dataset.povCharacter === character);
          (chosen || section.current)?.querySelector<HTMLButtonElement>('.rp-character-picker-trigger')?.focus();
        });
      },
    });
  }

  useEffect(() => {
    setSelectedCharId(null);
  }, [chapterId]);

  useEffect(() => {
    if (!focusedCharacterId) return;
    setActiveTab('notes');
    setSelectedCharId(focusedCharacterId);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLButtonElement>(`[data-member-id="${focusedCharacterId}"]`);
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, [focusedCharacterId, focusedCharacterTs]);

  const reportCharacter = demoCast?.onCharacterOpen;
  useEffect(() => {
    if (selectedCharId) reportCharacter?.();
  }, [selectedCharId, reportCharacter]);

  const charById = useMemo(() => {
    const map = new Map<string, Character>();
    for (const c of bookCharacters) map.set(c.id, c);
    return map;
  }, [bookCharacters]);

  const selectedChar = useMemo(() => {
    if (!selectedCharId) return null;
    const fromBook = charById.get(selectedCharId);
    if (fromBook) return fromBook;
    return chapterMembers.find((m) => m.character_id === selectedCharId)?.characters ?? null;
  }, [selectedCharId, charById, chapterMembers]);

  const isDraftScene = Boolean(isDraft || draftId);
  const notes = useMemo(() => {
    if (isDraftScene) return [];
    if (chapterId) return allNotes.filter((n) => n.chapter_id === chapterId);
    return allNotes.filter((n) => !n.chapter_id);
  }, [allNotes, chapterId, isDraftScene]);
  const [activeTab, setActiveTab] = useState<'notes' | 'versions' | 'chapter'>('notes');
  // Вкладке есть что показать, только когда в книге есть хотя бы вторая глава.
  const hasOtherChapter = bookChapters.length > 1;
  const shownTab = activeTab === 'chapter' && !hasOtherChapter ? 'notes' : activeTab;
  const draftKey = `${userId}:${bookId}:${draftId ?? chapterId}`;
  const { draft: { open: showForm, kind: formKind, text: formText, label: formCustomLabel }, patch: patchForm, reset: resetForm } = useKeptDraft(`note-new:${draftKey}`, NEW_NOTE, isBlankNote);
  const { draft: { note: editedNote, kind: editKind, text: editText, label: editCustomLabel }, patch: patchEdit, reset: resetEdit } = useKeptDraft(`note-edit:${draftKey}`, NO_EDIT, isUnchangedNote);
  // Заметку могли удалить, пока её правка ждала.
  const editingId = notes.some((n) => n.id === editedNote?.id) ? editedNote?.id : null;
  const resizeFormText = useAutoResize(formText);
  const formField = useRef<HTMLTextAreaElement | null>(null);
  const formTextRef = useCallback((el: HTMLTextAreaElement | null) => {
    formField.current = el;
    resizeFormText(el);
  }, [resizeFormText]);
  const editTextRef = useAutoResize(editText);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; text: string } | null>(null);

  // Форма, вернувшаяся вместе с главой, фокус не забирает: его ждёт только тот, кто открыл её сам.
  const openedHere = useRef(false);

  // Писатель добавляет заметку посреди фразы: после формы курсор возвращается туда же.
  const panelRef = useRef<HTMLElement>(null);
  useHoldFocusWhileDisabled(true, panelRef);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const addNoteRef = useRef<HTMLButtonElement>(null);
  const editReturnRef = useRef<HTMLElement | null>(null);
  const openForm = () => {
    returnFocusRef.current = typingCursor(panelRef.current);
    openedHere.current = true;
    patchForm({ open: true });
  };
  const closeNoteForm = useRef(onNoteFormClose);
  useEffect(() => { closeNoteForm.current = onNoteFormClose; });
  useEffect(() => () => {
    openedHere.current = false;
    returnFocusRef.current = null;
    closeNoteForm.current?.();
  }, [draftKey]);
  // До отрисовки, а не после: иначе буква, набранная сразу за Alt+N, попадала в рукопись, а не в заметку.
  const [focusRequest, setFocusRequest] = useState(0);
  useLayoutEffect(() => {
    if (!noteRequest) return;
    setActiveTab('notes');
    returnFocusRef.current = typingCursor(panelRef.current) ?? returnFocusRef.current;
    openedHere.current = true;
    patchForm({ open: true });
    setFocusRequest(noteRequest);
    // Только нажатие Alt+N: смена главы форму не открывает.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteRequest]);
  // Форма могла остаться открытой с прошлого раза, и тогда поле само фокус не получит. Отдельным проходом: к нему
  // форма уже на экране, а выехавшая шторка успела забрать фокус себе и запомнить, куда его вернуть.
  useLayoutEffect(() => {
    const field = formField.current;
    if (!focusRequest || !field) return;
    field.focus();
    // Недописанная заметка вернулась вместе со шторкой или вкладкой: курсор вставал бы перед написанным.
    if (field.selectionEnd === 0) field.setSelectionRange(field.value.length, field.value.length);
  }, [focusRequest]);
  const formWasOpen = useRef<string | null>(null);
  useEffect(() => {
    const closed = formWasOpen.current === draftKey && !showForm; // сменилась глава — форму закрыл не автор
    formWasOpen.current = showForm ? draftKey : null;
    if (!closed) return;
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back?.isConnected) returnToText(back);
    else if (addNoteRef.current && isFocusLost(addNoteRef.current)) returnToText(addNoteRef.current);
  }, [showForm, draftKey]);
  // Правка заметки: курсор возвращается в текст, а начатая с клавиатуры — на карандаш той же заметки.
  const lastEdit = useRef<{ id: string; draftKey: string } | null>(null);
  useEffect(() => {
    const ended = editingId ? null : lastEdit.current;
    lastEdit.current = editingId ? { id: editingId, draftKey } : null;
    if (!ended || ended.draftKey !== draftKey) return;
    const back = editReturnRef.current;
    editReturnRef.current = null;
    // Пока заметка записывалась, автор мог сам перейти в другое поле.
    const pencil = panelRef.current?.querySelector<HTMLElement>(`[data-focus-id="${ended.id}"]`);
    if (!isFocusLost(pencil)) return;
    if (back?.isConnected) returnToText(back);
    else pencil?.focus();
  }, [editingId, draftKey]);

  // Пока заметка записывается, поля только для чтения (readOnly={saving}, фокус остаётся): дописанное после
  // Ctrl+Enter в неё уже не попало бы и пропало вместе с формой.
  const handleAdd = async () => {
    const note = await onAdd(formKind, formText,
      formKind === 'custom' ? formCustomLabel || undefined : undefined,
      undefined, chapterId);
    if (!note) return;
    resetForm();
    onNoteFormClose?.();
  };

  const focusAfterDelete = useFocusAfterDelete(allNotes, addNoteRef);
  const requestDelete = (note: Note) => {
    setConfirmDelete({ id: note.id, text: note.text });
  };

  const startEdit = (n: Note) => {
    editReturnRef.current = typingCursor(panelRef.current);
    openedHere.current = true;
    patchEdit({ note: n, kind: n.kind, text: n.text, label: n.custom_label ?? '' });
  };

  const handleUpdate = async () => {
    if (!editingId) return;
    const updated = await onUpdate(editingId, editKind, editText,
      editKind === 'custom' ? editCustomLabel || undefined : undefined,
      editKind === 'custom' ? editedNote?.custom_color ?? undefined : undefined,
      editedNote ? { text: editedNote.text } : undefined);
    if (updated) resetEdit();
  };

  return (
    <aside className="rp" ref={panelRef}>
      <div className="rp-head" role="tablist" onMouseDown={keepTypingFocus} onKeyDown={onTablistKeyDown} aria-label="Панели редактора">
        <button
          type="button"
          id="rp-tab-notes"
          role="tab"
          aria-selected={shownTab === 'notes'}
          aria-controls="rp-panel-notes"
          className={'rp-tab' + (shownTab === 'notes' ? ' rp-tab--on' : '')}
          onClick={() => setActiveTab('notes')}
        >
          Заметки
        </button>
        <button
          type="button"
          id="rp-tab-versions"
          role="tab"
          aria-selected={shownTab === 'versions'}
          aria-controls="rp-panel-versions"
          className={'rp-tab' + (shownTab === 'versions' ? ' rp-tab--on' : '')}
          onClick={() => setActiveTab('versions')}
        >
          Версии
        </button>
        {hasOtherChapter && (
          <button
            type="button"
            id="rp-tab-chapter"
            role="tab"
            aria-selected={shownTab === 'chapter'}
            aria-controls="rp-panel-chapter"
            className={'rp-tab' + (shownTab === 'chapter' ? ' rp-tab--on' : '')}
            onClick={() => setActiveTab('chapter')}
          >
            Другая глава
          </button>
        )}
        <span style={{ flex: 1 }} />
        {shownTab === 'notes' && (
          <button ref={addNoteRef} className="tb-btn" onMouseDown={keepTextFocus} onClick={() => { if (showForm) { patchForm({ open: false }); onNoteFormClose?.(); } else openForm(); }} title="Добавить заметку" aria-label="Добавить заметку">
            <Icon name="plus" size={14} />
          </button>
        )}
      </div>
      <div className="rp-body">
        {noteError && (
          <ErrorBanner message={noteError} onDismiss={clearNoteError} size="sm" style={{ marginBottom: 8 }} />
        )}
        {shownTab === 'versions' && (
          <div id="rp-panel-versions" role="tabpanel" aria-labelledby="rp-tab-versions" tabIndex={0}>
            {demoCast && (
              <p className="rp-demo-note">
                Студия сама сохраняет версии главы, пока вы пишете. Любую можно открыть и вернуть.
                В демо изменения не сохраняются, поэтому версий здесь нет.
              </p>
            )}
            {chapterId && bookId && userId && !demo && (
              <Suspense fallback={<div style={{ padding: 24, color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>Загрузка…</div>}>
              <VersionsPanel
                chapterId={chapterId}
                chapterTitle={chapterTitle}
                bookId={bookId}
                userId={userId}
                currentContent={currentContent ?? ''}
                isPro={isPro ?? false}
                onRestoreContent={onRestoreContent}
                onBeforeRestore={onBeforeRestore}
                onRebase={onRebase}
              />
              </Suspense>
            )}
            {!chapterId && (
              <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>
                {isDraftScene ? 'История версий доступна только для глав книги' : 'Выберите главу'}
              </div>
            )}
          </div>
        )}
        {shownTab === 'chapter' && bookId && (
          <div id="rp-panel-chapter" className="rp-notes-panel" role="tabpanel" aria-labelledby="rp-tab-chapter" tabIndex={0}>
            <Suspense fallback={<div style={{ padding: 24, color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>Загрузка…</div>}>
              <OtherChapterPanel bookId={bookId} chapterId={chapterId} />
            </Suspense>
          </div>
        )}
        {shownTab === 'notes' && (
          <div id="rp-panel-notes" className="rp-notes-panel" role="tabpanel" aria-labelledby="rp-tab-notes" tabIndex={0}>
          {chapterId && (
            <>
            <section ref={povSection} className="rp-members" onMouseDown={keepTypingFocus} aria-label="От чьего лица (POV)">
              <div className="rp-members-head">От чьего лица (POV)</div>
              {povMembers.map((member) => {
                const name = memberLabel(member);
                return (
                  <div key={member.character_id} className="rp-character-row" data-pov-character={member.character_id}>
                    {canEditLinks ? (
                      <ChapterCharacterPicker
                        label={`Сменить POV: ${name}`}
                        labelFor={labelFor}
                        choices={bookCharacters.filter((character) => character.id !== member.character_id)}
                        disabled={linksUpdating}
                        loading={charactersLoading}
                        loadMore={loadMore}
                        onChoose={(id) => saveCharacterLink('setPov', id, member.character_id)}
                        emptyMessage={charactersOffline ? NOT_LOADED_OFFLINE : 'Других персонажей пока нет'}
                      >
                        <ChapterCharacterName member={member} label={name} />
                        <Icon name="chevd" size={12} />
                      </ChapterCharacterPicker>
                    ) : <div className="rp-member"><ChapterCharacterName member={member} label={name} /></div>}
                    {canEditLinks && (
                      <button
                        type="button"
                        className="rp-character-remove"
                        aria-disabled={linksUpdating}
                        aria-label={`Снять POV: ${name}`}
                        onClick={() => saveCharacterLink('clearPov', member.character_id)}
                      >×</button>
                    )}
                  </div>
                );
              })}
              {canEditLinks && povMembers.length === 0 && (
                <ChapterCharacterPicker
                  key={chapterId}
                  label="Назначить POV"
                  labelFor={labelFor}
                  choices={bookCharacters}
                  disabled={linksUpdating || membersLoading}
                  loading={charactersLoading}
                  loadMore={loadMore}
                  onChoose={(id) => saveCharacterLink('setPov', id)}
                  emptyMessage={charactersOffline ? NOT_LOADED_OFFLINE : 'В книге пока нет персонажей'}
                >
                  + Назначить POV
                </ChapterCharacterPicker>
              )}
              {povError && <ErrorBanner size="sm" message={toUserMessage(povError)} />}
              {!canEditLinks && povMembers.length === 0 && <p className="rp-character-empty">POV не назначен</p>}
            </section>
            <section ref={sceneSection} className="rp-members" onMouseDown={keepTypingFocus} aria-label="Персонажи главы">
              <div className="rp-members-head">Персонажи главы</div>
              {canEditLinks && !charactersLoading && !charactersOffline && bookCharacters.length === 0 ? (
                <button type="button" className="rp-member-btn rp-character-picker-trigger" onClick={() => navigate(`/books/${bookId}/characters?create=true`)}>
                  + Создать персонажа
                </button>
              ) : canEditLinks && (
                <ChapterCharacterPicker
                  key={chapterId}
                  label="Добавить персонажа"
                  labelFor={labelFor}
                  choices={addChoices}
                  disabled={linksUpdating || membersLoading}
                  loading={charactersLoading}
                  loadMore={loadMore}
                  onChoose={(id) => saveCharacterLink('attach', id)}
                  emptyMessage={charactersOffline ? NOT_LOADED_OFFLINE : bookCharacters.length ? 'Все персонажи уже добавлены' : 'В книге пока нет персонажей'}
                >
                  + Добавить персонажа
                </ChapterCharacterPicker>
              )}
              {sceneError && <ErrorBanner size="sm" message={toUserMessage(sceneError)} />}
              {membersLoading && <p className="rp-character-empty" role="status">{membersFetch === 'paused' ? NOT_LOADED_OFFLINE : 'Загружаем персонажей…'}</p>}
              {sceneMembers.map((member) => {
                const name = memberLabel(member);
                const isSelected = selectedCharId === member.character_id;
                return (
                  <div key={member.character_id} className="rp-character-row">
                    <button
                      type="button"
                      data-member-id={member.character_id}
                      aria-expanded={isSelected}
                      aria-label={`${name}${member.is_pov ? ' (POV)' : ''}`}
                      className={'rp-member-btn' + (isSelected ? ' rp-member-btn--selected' : '')}
                      onClick={() => setSelectedCharId((prev) => (prev === member.character_id ? null : member.character_id))}
                    >
                      <ChapterCharacterName member={member} label={name} />
                      {member.is_pov && <span className="rp-member-pov">POV</span>}
                    </button>
                    {canEditLinks && member.manually_added && (
                      <button
                        type="button"
                        className="rp-character-remove"
                        aria-disabled={linksUpdating}
                        aria-label={`Открепить от главы: ${name}`}
                        onClick={() => saveCharacterLink('detach', member.character_id)}
                      >×</button>
                    )}
                  </div>
                );
              })}

              {relationPairs.length > 0 && bookId && (
                <div className="rp-rels" role="group" aria-label="Отношения героев в этой главе">
                  <div className="rp-rels-head">{historyReady ? 'Отношения к концу главы' : 'Отношения'}</div>
                  {relationPairs.map((pair) => {
                    const first = memberLabel(chapterMembers.find((m) => m.character_id === pair.firstId));
                    const second = memberLabel(chapterMembers.find((m) => m.character_id === pair.secondId));
                    const text = [pair.labelFirst, pair.labelSecond].filter(Boolean).join(' / ') || 'Без подписи';
                    return (
                      <button
                        key={pair.id}
                        type="button"
                        className="rp-rel"
                        aria-label={`${first} и ${second}: ${text}${pair.isSecret ? '; секретная связь' : ''}. Открыть историю`}
                        onClick={() => {
                          const params = new URLSearchParams({ character: pair.firstId, view: 'relationships', chapter: chapterId!, relation: pair.id, from: 'editor' });
                          openSection(`/books/${bookId}/characters?${params}`);
                        }}
                      >
                        <span className="rp-rel-names">{first} <span aria-hidden="true">↔</span> {second}</span>
                        <span className="rp-rel-label">{pair.isSecret && <Icon name="lock" size={11} />} {text}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {chapterPlaces.length > 0 && bookId && (
                <div className="rp-rels" role="group" aria-label="Места в этой главе">
                  <div className="rp-rels-head">Места в главе</div>
                  {chapterPlaces.map((place) => (
                    <button
                      key={place.id}
                      type="button"
                      className="rp-rel"
                      aria-label={`${place.name}: показать на карте`}
                      onClick={() => openSection(`/books/${bookId}/map?loc=${place.id}`)}
                    >
                      <span className="rp-rel-names"><span aria-hidden="true">{TYPE_GLYPHS[place.type]} </span>{place.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {selectedChar && (
                <div
                  className="rp-char-dossier"
                  role="region"
                  aria-label={`Досье персонажа: ${selectedChar.name}`}
                >
                  <div className="rp-char-dossier-head">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="rp-char-dossier-name">{selectedChar.name}</div>
                      <div className="rp-char-dossier-role">
                        {ROLE_LABELS[selectedChar.role] ?? selectedChar.role}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rp-char-dossier-close"
                      onClick={() => setSelectedCharId(null)}
                      aria-label="Закрыть досье"
                      title="Закрыть"
                    >
                      ✕
                    </button>
                  </div>

                  {selectedChar.quote && (
                    <div className="rp-char-dossier-snippet">
                      {displayQuote(selectedChar.quote)}
                    </div>
                  )}
                  {(selectedChar.appearance || selectedChar.personality) && (
                    <dl className="rp-char-dossier-details">
                      {selectedChar.appearance && <><dt>Внешность</dt><dd>{selectedChar.appearance}</dd></>}
                      {selectedChar.personality && <><dt>Характер</dt><dd>{selectedChar.personality}</dd></>}
                    </dl>
                  )}

                  {bookId && (
                    <div className="rp-char-dossier-actions">
                      <button
                        type="button"
                        className="rp-char-dossier-link"
                        onClick={() => openSection(`/books/${bookId}/characters?char=${selectedChar.id}`)}
                      >
                        В картотеку →
                      </button>
                      <button
                        type="button"
                        className="rp-char-dossier-link"
                        onClick={() => {
                          const params = new URLSearchParams({ character: selectedChar.id, view: 'relationships', ...(chapterId ? { chapter: chapterId } : {}), from: 'editor' });
                          openSection(`/books/${bookId}/characters?${params}`);
                        }}
                      >
                        Связи персонажа →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
            </>
          )}
          <>
            {showForm && (
              <div style={{ padding: '12px 14px 14px', borderBottom: '1px solid var(--border-soft)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'nowrap', alignItems: 'center' }}>
                  {(['idea', 'question', 'todo', 'important'] as NoteKind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={formKind === k}
                      onClick={() => patchForm({ kind: k })}
                      className="note-kind-chip"
                      style={{
                        fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                        border: `1px solid ${formKind === k ? KIND_COLORS[k] : 'var(--border)'}`,
                        ...(formKind === k ? { background: KIND_COLORS_SOFT[k] } : {}),
                        color: formKind === k ? KIND_COLORS[k] : 'var(--ink-3)',
                        transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                      }}
                    >{labels[k]}</button>
                  ))}
                  <span style={{ width: 1, height: 12, background: 'var(--border)', flexShrink: 0, margin: '0 1px' }} />
                  <button
                    type="button"
                    aria-pressed={formKind === 'custom'}
                    onClick={() => patchForm({ kind: 'custom' })}
                    className="note-kind-chip"
                    style={{
                      fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                      border: `1px solid ${formKind === 'custom' ? 'var(--border-strong)' : 'var(--border)'}`,
                      ...(formKind === 'custom' ? { background: 'var(--surface-2)' } : {}),
                      color: formKind === 'custom' ? 'var(--ink)' : 'var(--ink-3)',
                      transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                    }}
                  >{labels.custom}</button>
                </div>
                {formKind === 'custom' && (
                  <input
                    className="input"
                    aria-label="Название своего типа заметки"
                    placeholder="Название типа…"
                    value={formCustomLabel}
                    readOnly={saving}
                    onChange={(e) => patchForm({ label: e.target.value })}
                    style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                    maxLength={32}
                  />
                )}
                <textarea
                  ref={formTextRef}
                  className="input input--textarea"
                  rows={3}
                  placeholder="Текст заметки…"
                  aria-label="Текст заметки"
                  value={formText}
                  readOnly={saving}
                  onChange={(e) => patchForm({ text: e.target.value })}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void handleAdd(); }
                  }}
                  style={{ fontSize: 'var(--fs-sm)' }}
                  autoFocus={openedHere.current}
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn--ghost"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px' }}
                    onClick={() => { resetForm(); onNoteFormClose?.(); }}
                  >Отмена</button>
                  <button
                    className="btn btn--primary"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}
                    onClick={handleAdd}
                    disabled={saving || !formText.trim()}
                  >
                    {saving && <span className="btn-spinner" style={{ width: 10, height: 10 }} />}
                    {saving ? 'Сохраняем…' : 'Сохранить'}
                  </button>
                </div>
              </div>
            )}
            {notesPending && !notesFailed && notesFetch !== 'paused' && !demo && notes.length === 0 && !showForm && (
              <p style={{ padding: '24px 14px', margin: 0, color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }} role="status">Загрузка…</p>
            )}
            {/* Сбой — не «заметок нет»: иначе автор решит, что они пропали. */}
            {notesFailed && notes.length === 0 && !showForm && (
              <div role="alert" style={{ padding: '24px 14px', color: 'var(--ink-3)', fontSize: 'var(--fs-sm)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                <span>Заметки не загрузились, но они на месте.{notesError && ` ${toUserMessage(notesError, 'Сервер не ответил. Попробуйте ещё раз.')}`}</span>
                <button type="button" className="btn btn--primary" style={{ fontSize: 'var(--fs-sm)' }} disabled={notesFetch === 'fetching'} onMouseDown={keepTextFocus} onClick={() => void refetchNotes()}>
                  {notesFetch === 'fetching' ? 'Загружаем…' : 'Повторить'}
                </button>
              </div>
            )}
            {!notesFailed && !(notesPending && notesFetch !== 'paused' && !demo) && notes.length === 0 && !showForm && (
              <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                {notesPending && !demo ? NOT_LOADED_OFFLINE : chapterId ? 'Заметок для этой главы нет' : isDraftScene ? 'Заметок для этого черновика нет' : 'Нет заметок'}
                <button className="btn btn--primary" style={{ fontSize: 'var(--fs-sm)', display: 'flex', alignItems: 'center', gap: 6 }} onMouseDown={keepTextFocus} onClick={openForm}>
                  <Icon name="plus" size={13} /> Добавить заметку
                </button>
              </div>
            )}
          </>
          {notes.map((n) => (
          <div key={n.id} className={'mn' + (n.kind !== 'idea' ? ' mn--' + n.kind : '')}>
            {editingId === n.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'nowrap', alignItems: 'center' }}>
                  {(['idea', 'question', 'todo', 'important'] as NoteKind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={editKind === k}
                      onClick={() => patchEdit({ kind: k })}
                      className="note-kind-chip"
                      style={{
                        fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                        border: `1px solid ${editKind === k ? KIND_COLORS[k] : 'var(--border)'}`,
                        ...(editKind === k ? { background: KIND_COLORS_SOFT[k] } : {}),
                        color: editKind === k ? KIND_COLORS[k] : 'var(--ink-3)',
                        transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                      }}
                    >{labels[k]}</button>
                  ))}
                  <span style={{ width: 1, height: 12, background: 'var(--border)', flexShrink: 0, margin: '0 1px' }} />
                  <button
                    type="button"
                    aria-pressed={editKind === 'custom'}
                    onClick={() => patchEdit({ kind: 'custom' })}
                    className="note-kind-chip"
                    style={{
                      fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                      border: `1px solid ${editKind === 'custom' ? 'var(--border-strong)' : 'var(--border)'}`,
                      ...(editKind === 'custom' ? { background: 'var(--surface-2)' } : {}),
                      color: editKind === 'custom' ? 'var(--ink)' : 'var(--ink-3)',
                      transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                    }}
                  >{labels.custom}</button>
                </div>
                {editKind === 'custom' && (
                  <input
                    className="input"
                    aria-label="Название своего типа заметки"
                    placeholder="Название типа…"
                    value={editCustomLabel}
                    readOnly={saving}
                    onChange={(e) => patchEdit({ label: e.target.value })}
                    style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                    maxLength={32}
                  />
                )}
                <textarea
                  ref={editTextRef}
                  aria-label="Текст заметки"
                  className="input input--textarea"
                  rows={3}
                  value={editText}
                  readOnly={saving}
                  onChange={(e) => patchEdit({ text: e.target.value })}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void handleUpdate(); }
                  }}
                  style={{ fontSize: 'var(--fs-sm)' }}
                  autoFocus={openedHere.current}
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn--ghost"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px' }}
                    onClick={resetEdit}
                  >Отмена</button>
                  <button
                    className="btn btn--primary"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}
                    onClick={handleUpdate}
                    disabled={saving || !editText.trim()}
                  >
                    {saving && <span className="btn-spinner" style={{ width: 10, height: 10 }} />}
                    {saving ? 'Сохраняем…' : 'Сохранить'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mn-head">
                  <span className="mn-label">{n.kind === 'custom' ? (n.custom_label || labels.custom) : labels[n.kind]}</span>
                  <span className="mn-time">{formatDay(n.created_at)}</span>
                  <div className="mn-actions">
                    <button
                      className="tb-btn"
                      data-focus-id={n.id}
                      onMouseDown={keepTextFocus}
                      onClick={() => startEdit(n)}
                      // Фокус возвращается сюда: удержанный на «Отмена» Enter открыл бы правку снова.
                      onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
                      title="Редактировать заметку"
                      aria-label="Редактировать заметку"
                    ><Icon name="pencil" size={12} /></button>
                    <button
                      className="tb-btn"
                      onMouseDown={keepTypingFocus}
                      onClick={() => requestDelete(n)}
                      title="Удалить заметку"
                      aria-label="Удалить заметку"
                    ><Icon name="trash" size={12} /></button>
                  </div>
                </div>
                <div className="mn-text">{n.text}</div>
              </>
            )}
          </div>
          ))}
          {notes.length > 0 && !showForm && !editingId && (
            <button className="btn rp-add-note" onMouseDown={keepTextFocus} onClick={openForm}>
              <Icon name="plus" size={13} /> Добавить заметку
            </button>
          )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!confirmDelete}
        message={noteDeleteQuestion(confirmDelete?.text ?? '')}
        onConfirm={() => {
          focusAfterDelete(confirmDelete!.id, notes);
          handleDelete(confirmDelete!.id);
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </aside>
  );
}
