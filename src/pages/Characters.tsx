import { onTablistKeyDown } from '../lib/tablistKeys';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCharacterFilter, type RoleFilter } from '../lib/useCharacterFilter';
import { motion } from 'framer-motion';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useErrorState } from '../lib/useErrorState';
import { useResponsive } from '../lib/useResponsive';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { isBookNotFound } from '../lib/errors';
import { quoteStart } from '../lib/displayQuote';
import { characterLabel, namesakeMark } from '../lib/characterNames';
import type { CharacterRelationship } from '../lib/relationships';
import { BookLoadError } from '../components/BookLoadError';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { Sidebar, WithMode } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { CharacterFieldCard } from '../components/CharacterFieldCard';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { useAuth } from '../lib/auth';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import {
  initialsFromName,
  isBlankCharacter,
  ROLE_LABELS,
  ROLE_COLOR,
  ROLE_PORTRAIT_BG,
  type Character,
  type CharacterPatch,
} from '../lib/characters';
import { useBook, useCharacters, useRelationships, useCharacterSearch, useMyCollaborations } from '../lib/queries';
import { roleInBook } from '../lib/collaborators';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { useCharacterNavigation } from '../lib/useCharacterNavigation';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import { useDiscardEmptyDraft } from '../lib/useDiscardEmptyDraft';
import { useCharacterMutations } from '../lib/useCharacterMutations';
import { CharacterHeroBlock } from '../components/CharacterHeroBlock';
import { CharacterRelationshipsSection } from '../components/CharacterRelationsBlock';
import { LinkedEvents } from '../components/LinkedEvents';
import { CharacterChaptersTab } from '../components/CharacterChaptersTab';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { useFocusAfterDelete } from '../lib/useModalFocus';
import { isOfflineStoragePersistent, useOutboxBookItems } from '../lib/offlineStore';
import type { SeenText } from '../lib/longText';

type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';
type DetailTab = 'info' | 'chapters' | 'relationships';

const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: 'all', label: 'все' },
  { value: 'protagonist', label: 'гл.' },
  { value: 'secondary', label: 'вт.' },
  { value: 'minor', label: 'эп.' },
];


export default function Characters() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user, isOfflineSession } = useAuth();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();

  const { limits, ownerPlan } = useBookEntitlements(bookId);
  const [showUpgrade, setShowUpgrade] = useState(false);

  const { data: book, error: bookError } = useBook(bookId);
  const { data: collaborations } = useMyCollaborations(user?.id);
  // Только явная роль читателя: пока роль неизвестна, управление остаётся (запись всё равно проверяет база).
  const readOnly = roleInBook(book, user?.id, collaborations) === 'viewer';
  const { data: characters, error: charsQueryError, fetchNextPage, hasNextPage, isFetching: isFetchingCharacters, isFetchNextPageError, refetch: refetchCharacters } = useCharacters(bookId);
  const { data: relationships, error: relsQueryError } = useRelationships(bookId);
  const { error: mutationError, setError, clearError } = useErrorState();
  useEffect(() => {
    if (!mutationError) return;
    const t = setTimeout(clearError, 4000);
    return () => clearTimeout(t);
  }, [mutationError, clearError]);
  const queryError = (!book ? bookError : null) ?? (!characters ? charsQueryError : null) ?? (!relationships ? relsQueryError : null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [query, setQuery] = useState('');
  // Кнопка сброса исчезает вместе с фокусом: он переходит на «Все».
  const allRef = useRef<HTMLButtonElement>(null);
  const [charToDelete, setCharToDelete] = useState<Character | null>(null);
  const { isMobile } = useResponsive();
  const [sbOpen, setSbOpen] = useState(false);

  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(id);
  }, [query]);

  const isSearchActive = debouncedQuery.trim() !== '' || roleFilter !== 'all';
  const isTyping = query !== debouncedQuery;
  const allowServerSearch = isOnline && !isOfflineSession;
  const { data: searchResults } = useCharacterSearch(
    allowServerSearch ? bookId : undefined,
    debouncedQuery,
    roleFilter,
  );
  const clientFiltered = useCharacterFilter(characters, roleFilter, query);
  const filtered = isSearchActive && !isTyping && allowServerSearch
    ? (searchResults ?? clientFiltered)
    : clientFiltered;

  const { activeId, search, setSearch, viewMode, setViewMode, selectCharacter, goToGrid, clearCharacter } = useCharacterNavigation({
    isMobile,
    characters,
    filtered,
    hasNextPage,
    isFetchingNextPage: isFetchingCharacters,
    isFetchNextPageError: isFetchNextPageError || !!charsQueryError,
    fetchNextPage,
    deletingId: charToDelete?.id,
  });

  const viewParam = search.get('view');
  const detailTab: DetailTab = viewParam === 'relationships' || viewParam === 'chapters' ? viewParam : 'info';
  const setDetailTab = (tab: DetailTab) => {
    const next = new URLSearchParams(search);
    if (tab === 'info') next.delete('view'); else next.set('view', tab);
    setSearch(next);
  };
  useEffect(() => {
    if (detailTab === 'relationships' && hasNextPage && !isFetchingCharacters && !charsQueryError) void fetchNextPage();
  }, [detailTab, hasNextPage, isFetchingCharacters, charsQueryError, fetchNextPage]);

  const active = useMemo(
    () => (characters && activeId ? characters.find((c) => c.id === activeId) ?? null : null),
    [characters, activeId],
  );

  // Хук мутаций объявлен ниже (ему нужны обработчики страницы), поэтому патч кэша берём через ref.
  const patchLocalRef = useRef<(id: string, patch: CharacterPatch) => SeenText | undefined>(() => undefined);
  const { scheduleSave: debouncedSave, flush, cancel: cancelSave } = useDebouncedSave<CharacterPatch>(
    async (id, patch, seen) => {
      setSaveState('saving');
      try {
        const res = await onUpdate(id, patch, seen);
        setSaveState(res.offline ? 'offline' : 'saved');
      } catch (e) {
        setSaveState('error');
        setError(e);
        throw e;
      }
    },
    700,
    () => (bookId ? { kind: 'character_update', bookId } : null),
  );

  const scheduleSave = useCallback((id: string, patch: CharacterPatch) => {
    const seen = patchLocalRef.current(id, patch);
    setSaveState('saving');
    debouncedSave(id, patch, seen);
  }, [debouncedSave]);


  // Очередь ушла на сервер — «Сохранено локально» больше не правда. Следим за переходом
  // «было в очереди → пусто»: сразу после записи список очереди ещё не обновился.
  const hasQueued = useOutboxBookItems(bookId).some((it) => it.kind.startsWith('character_'));
  const hadQueuedRef = useRef(false);
  useEffect(() => {
    if (hadQueuedRef.current && !hasQueued) setSaveState((s) => (s === 'offline' ? 'saved' : s));
    hadQueuedRef.current = hasQueued;
  }, [hasQueued]);

  const lastActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    const newId = active?.id ?? null;
    if (lastActiveIdRef.current && lastActiveIdRef.current !== newId) {
      void flush();
    }
    lastActiveIdRef.current = newId;
  }, [active, flush]);

  const { markDraft } = useDiscardEmptyDraft({
    isViewing: (id) => active?.id === id && (isMobile || viewMode === 'detail'),
    isEmpty: (id) => {
      const c = characters?.find((x) => x.id === id);
      const hasRelations = relationships?.some((r) => r.char_a_id === id || r.char_b_id === id) ?? true;
      return !!c && isBlankCharacter(c) && !hasRelations;
    },
    discard: (id) => onDeleteConfirmed(id).catch(setError),
  });

  const handleCreated = useCallback((id: string) => {
    markDraft(id);
    const next = new URLSearchParams(search);
    next.delete('create'); // prevent stale ?create=true being reintroduced after async creation
    next.delete('char');
    next.delete('view'); // создали из «Связей»: новый герой начинается со сведений
    next.set('character', id);
    setSearch(next, { replace: false });
    setViewMode('detail');
  }, [search, setSearch, setViewMode, markDraft]);

  const handleDeleted = useCallback((remaining: Character[], deletedId: string) => {
    setCharToDelete(null);
    if (deletedId !== activeId) return;
    const next = new URLSearchParams(search);
    next.delete('char');
    if (remaining.length > 0) {
      next.set('character', remaining[0].id);
    } else {
      next.delete('character');
      setViewMode('grid');
    }
    setSearch(next, { replace: true });
  }, [search, setSearch, setViewMode, activeId]);

  const { onCreate, onUpdate, onDeleteConfirmed, patchLocal } = useCharacterMutations({
    bookId,
    userId: user?.id,
    characters,
    hasNextPage,
    cancelSave,
    onError: setError,
    onCreated: handleCreated,
    onDeleted: handleDeleted,
    onPlanLimit: () => setShowUpgrade(true),
  });

  patchLocalRef.current = patchLocal;
  /** Картотека — «Новый персонаж»; карточка героя — кнопка возврата к списку. */
  const headBtnRef = useRef<HTMLButtonElement>(null);
  // Ждём, пока закроется окно (оно открыто до ответа сервера) и вместо удалённого откроется следующий герой.
  const deleteSettled = !charToDelete && (!activeId || !!active);
  const focusAfterDelete = useFocusAfterDelete(deleteSettled ? characters : undefined, headBtnRef);

  const onCreateRef = useRef(onCreate);
  onCreateRef.current = onCreate;

  const handleCreate = useCallback(() => {
    if (readOnly) return;
    if ((characters?.length ?? 0) >= limits.maxCharacters) {
      setShowUpgrade(true);
    } else {
      void onCreateRef.current();
    }
  }, [readOnly, characters?.length, limits.maxCharacters]);

  useCreateOnMount(handleCreate);

  if (!bookId) return <Navigate to="/books" replace />;
  if (isBookNotFound(bookError)) return <BookNotFound />;

  if (queryError) return <BookLoadError error={queryError} backTo={`/books/${bookId}`} backLabel="К книге" />;

  if (!book || !characters || !relationships) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  const saveLabel: Record<SaveState, string> = {
    idle: '',
    saving: 'Сохранение…',
    saved: 'Сохранено',
    offline: isOfflineStoragePersistent() ? 'Сохранено локально' : 'Только в этой вкладке',
    error: 'Ошибка сохранения',
  };

  const saveStatus = (
    <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: saveState === 'error' ? 'var(--danger)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>
      {saveLabel[saveState]}
    </span>
  );
  // На телефоне статус встаёт на место названия раздела: рядом им тесно, и шапка переносилась на вторую строку.
  const statusInTitle = isMobile && !!active && saveState !== 'idle';

  const showSidebar = !isMobile;
  const showMain = true;
  const showGrid = !isMobile ? viewMode === 'grid' : !activeId;

  const activeIndex = active ? filtered.findIndex((c) => c.id === active.id) : -1;
  const prevChar = activeIndex > 0 ? (filtered[activeIndex - 1] ?? null) : null;
  const nextChar = activeIndex >= 0 && activeIndex < filtered.length - 1 ? (filtered[activeIndex + 1] ?? null) : null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
    <WithMode>
      <div className="as as-app" style={{ gridTemplateColumns: isMobile ? '1fr' : '260px 1fr' }}>
        {showSidebar && <Sidebar book={book} subtitle={`персонажи · ${filtered.length}`}><></></Sidebar>}

        {showMain && <main className="workspace-main">
          <header className="collection-header">
            <div className={showGrid ? 'tb collection-toolbar character-toolbar' : 'tb workspace-toolbar character-toolbar'}>
              <div className="collection-toolbar__title">
                {isMobile && (
                  <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация" style={{ flexShrink: 0 }}>
                    <Icon name="panel" size={16} />
                  </button>
                )}
                {isMobile && activeId && (
                  <button ref={headBtnRef} className="tb-btn" onClick={clearCharacter} title="К списку персонажей" aria-label="К списку персонажей">
                    <Icon name="arrows" size={16} />
                  </button>
                )}
                {!isMobile && viewMode === 'detail' && (
                  <button
                    ref={headBtnRef}
                    className="tb-btn"
                    onClick={goToGrid}
                    style={{ color: 'var(--accent)', borderColor: 'color-mix(in oklch, var(--accent) 25%, transparent)', gap: 5 }}
                  >
                    <Icon name="arrows" size={13} />
                    Сетка
                  </button>
                )}
                {statusInTitle ? saveStatus : <span style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)' }}>
                  {!isMobile && viewMode === 'detail' && active ? (active.name || 'Без имени') : (isMobile ? 'Персонажи' : 'Картотека персонажей')}
                </span>}
              </div>

              <div className={showGrid ? 'collection-toolbar__action' : 'workspace-toolbar__actions'}>
                {readOnly && <span className="chip">Только чтение</span>}
                {showGrid && !readOnly && (
                  <button ref={headBtnRef} onClick={handleCreate} className="tb-btn" title="Новый персонаж" aria-label="Новый персонаж">
                    <Icon name="plus" size={14} />
                  </button>
                )}

                {/* Detail: статус сохранения + стрелки навигации */}
                {!showGrid && !statusInTitle && saveStatus}
                {!showGrid && (
                  <div className="tb-grp">
                    <button
                      className="tb-btn"
                      onClick={() => prevChar && selectCharacter(prevChar.id)}
                      disabled={!prevChar}
                      title="Предыдущий персонаж"
                      aria-label="Предыдущий персонаж"
                    >
                      <Icon name="arrows" size={13} />
                    </button>
                    <button
                      className="tb-btn"
                      onClick={() => nextChar && selectCharacter(nextChar.id)}
                      disabled={!nextChar}
                      title="Следующий персонаж"
                      aria-label="Следующий персонаж"
                    >
                      <Icon name="chev" size={13} />
                    </button>
                  </div>
                )}

                {/* Переключатель grid / detail — только десктоп */}
                {!isMobile && (
                  <div className="tb-grp">
                    <button
                      className={'tb-btn' + (viewMode === 'grid' ? ' tb-btn--on' : '')}
                      onClick={goToGrid}
                      aria-pressed={viewMode === 'grid'}
                      title="Картотека (сетка)"
                      aria-label="Картотека (сетка)"
                    >
                      <Icon name="grid" size={14} />
                    </button>
                    <button
                      className={'tb-btn' + (viewMode === 'detail' ? ' tb-btn--on' : '')}
                      onClick={() => { if (activeId) setViewMode('detail'); }}
                      disabled={!activeId}
                      aria-pressed={viewMode === 'detail'}
                      title="Детальная карточка"
                      aria-label="Детальная карточка"
                    >
                      <Icon name="char" size={14} />
                    </button>
                  </div>
                )}
              </div>
              {showGrid && (
                <div className="collection-toolbar__filters">
                  <label className="tb-search">
                    <Icon name="search" size={12} />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Поиск"
                      aria-label="Поиск персонажей"
                      className="tb-search__input"
                    />
                  </label>
                  <div className="tb-grp" role="group" aria-label="Роль персонажа">
                    {ROLE_FILTERS.map((f) => (
                      <button
                        key={f.value}
                        ref={f.value === 'all' ? allRef : undefined}
                        type="button"
                        onClick={() => setRoleFilter(f.value)}
                        className={'tb-btn' + (roleFilter === f.value ? ' tb-btn--on' : '')}
                        aria-pressed={roleFilter === f.value}
                        title={f.value !== 'all' ? ROLE_LABELS[f.value] : undefined}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </header>

          {/* Основное содержимое */}
          {!showGrid && active ? (
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: isMobile ? '20px 16px' : '32px 48px' }}>
              <div style={{ width: '100%', maxWidth: 1160, margin: '0 auto', minWidth: 0 }}>
              <CharacterHeroBlock character={active} bookId={bookId!} onChange={(patch) => scheduleSave(active.id, patch)} onError={setError} isMobile={isMobile} readOnly={readOnly} />

              {/* Вкладки */}
              <div className="char-tabs" role="tablist" onKeyDown={onTablistKeyDown} aria-label="Вкладки персонажа">
                {(['info', 'chapters', 'relationships'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === tab}
                    onClick={() => setDetailTab(tab)}
                    className={`char-tab${detailTab === tab ? ' char-tab--on' : ''}`}
                  >
                    {tab === 'info' ? 'Сведения' : tab === 'chapters' ? 'Главы и события' : 'Связи'}
                  </button>
                ))}
              </div>

              {detailTab === 'info' ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 20, marginBottom: 24 }}>
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Внешность"
                      hint="Внешний вид, манера держаться, первое впечатление"
                      value={active.appearance}
                      onChange={(v) => scheduleSave(active.id, { appearance: v })}
                    />
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Характер"
                      hint="Черты личности, привычки, реакции на стресс"
                      value={active.personality}
                      onChange={(v) => scheduleSave(active.id, { personality: v })}
                    />
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Внутренний мир"
                      hint="Что думает и чувствует внутри — страхи, желания, скрытое"
                      value={active.interior_life}
                      onChange={(v) => scheduleSave(active.id, { interior_life: v })}
                    />
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Внешнее поведение"
                      hint="Как выглядит в глазах других — слова, поступки, маска"
                      value={active.exterior_life}
                      onChange={(v) => scheduleSave(active.id, { exterior_life: v })}
                    />
                    <div style={{ gridColumn: '1 / -1' }}>
                      <CharacterFieldCard
                        readOnly={readOnly}
                        label="Разрыв"
                        hint="Где внутреннее расходится с внешним — источник конфликта"
                        value={active.gap}
                        onChange={(v) => scheduleSave(active.id, { gap: v })}
                      />
                    </div>
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Предыстория"
                      hint="События прошлого, сформировавшие персонажа"
                      value={active.backstory}
                      onChange={(v) => scheduleSave(active.id, { backstory: v })}
                    />
                    <CharacterFieldCard
                      readOnly={readOnly}
                      label="Авторские заметки"
                      value={active.notes}
                      onChange={(v) => scheduleSave(active.id, { notes: v })}
                      warn
                    />
                  </div>

                </>
              ) : detailTab === 'chapters' ? (
                <>
                  <CharacterChaptersTab
                    characterId={active.id}
                    characterIndex={active.position}
                    onNavigate={(chapterId) => navigate(`/books/${bookId}/editor?chapter=${chapterId}`)}
                  />
                  <LinkedEvents bookId={bookId!} characterId={active.id} />
                </>
              ) : null}

              <div hidden={detailTab !== 'relationships'}>
                {charsQueryError && (
                  <div role="alert" className="rel-error">
                    Не удалось загрузить всех персонажей.
                    <button className="btn btn--ghost btn--sm" onClick={() => { if (isFetchNextPageError) void fetchNextPage(); else void refetchCharacters(); }}>
                      Повторить загрузку персонажей
                    </button>
                  </div>
                )}
                {hasNextPage ? (
                  <p className="rel-hint">{charsQueryError ? 'Граф будет доступен после загрузки всех персонажей.' : 'Загрузка связей и персонажей…'}</p>
                ) : (
                  <CharacterRelationshipsSection
                    bookId={bookId!}
                    activeId={active.id}
                    characters={characters}
                    userId={user?.id}
                    readOnly={readOnly}
                    onSelectCharacter={selectCharacter}
                    onCreateCharacter={readOnly ? undefined : handleCreate}
                    onNavigateChapter={(id) => navigate(`/books/${bookId}/editor?chapter=${id}`)}
                  />
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16, paddingBottom: 32 }}>
                {!readOnly && <button onClick={() => active && setCharToDelete(active)} className="btn btn--danger-ghost">Удалить персонажа</button>}
              </div>
              </div>
            </div>
          ) : (
            <CharacterGrid
              characters={filtered}
              all={characters}
              emptyAll={characters.length === 0}
              onSelect={selectCharacter}
              onCreate={readOnly ? undefined : handleCreate}
              onDelete={readOnly ? undefined : setCharToDelete}
              onClearFilter={() => { allRef.current?.focus(); setQuery(''); setRoleFilter('all'); }}
              hasMore={!!hasNextPage}
              onLoadMore={() => void fetchNextPage()}
              loadingMore={isFetchingCharacters}
            />
          )}
        </main>}

      </div>

      <ConfirmDialog
        open={!!charToDelete}
        message={charToDelete ? characterDeleteQuestion(charToDelete, characters, relationships) : ''}
        onConfirm={() => {
          focusAfterDelete(charToDelete!.id, filtered);
          return onDeleteConfirmed(charToDelete!.id);
        }}
        onCancel={() => setCharToDelete(null)}
      />
      <UpgradePrompt
        open={showUpgrade}
        feature="characters"
        ownerPlan={ownerPlan}
        onClose={() => setShowUpgrade(false)}
        onTrialActivated={() => { void onCreateRef.current(); }}
      />

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        subtitle={`персонажи · ${filtered.length}`}
      ><></></MobileSidebarDrawer>
    </WithMode>

    {mutationError && (
      <div
        role="alert"
        tabIndex={0}
        className="toast toast--error"
        onClick={clearError}
        onPointerDown={clearError}
        onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') clearError(); }}
      >
        {mutationError}
      </div>
    )}
    </motion.div>
  );
}

// ─── Обзорная сетка персонажей ────────────────────────────────────────────

const CHAR_CARD_HEIGHT = 168; // __portrait 110px + __body ~58px
const CHAR_GRID_GAP = 14;
const CHAR_GRID_PADDING = 24;
const CHAR_CARD_MIN_WIDTH = 160;

/** База удаляет связи героя вместе с ним: об этом говорим до удаления. */
function characterDeleteQuestion(character: Character, all: Character[], relationships: CharacterRelationship[]): string {
  const lost = relationships.filter((r) => r.char_a_id === character.id || r.char_b_id === character.id).length;
  const warning = lost > 0 ? `Связи с другими героями (${lost}) и их история тоже сотрутся.\n` : '';
  return `Удалить персонажа «${quoteStart(characterLabel(character, all), 120)}»?\n${warning}Это действие нельзя отменить.`;
}

function CharacterGrid({
  characters,
  all,
  emptyAll,
  onSelect,
  onCreate,
  onDelete,
  onClearFilter,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
}: {
  characters: Character[];
  /** Все герои книги: тёзка может быть скрыт фильтром. */
  all: Character[];
  emptyAll: boolean;
  onSelect: (id: string) => void;
  /** Без onCreate и onDelete картотека только для чтения. */
  onCreate?: () => void;
  onDelete?: (c: Character) => void;
  onClearFilter?: () => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  const hasItems = characters.length > 0;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasItems]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) onLoadMore?.(); },
      { rootMargin: '120px', root: containerRef.current },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasItems, hasMore, onLoadMore]);

  // characters[] + один слот для AddCard
  const allItems: (Character | null)[] = emptyAll || characters.length === 0
    ? []
    : onCreate ? [...characters, null] : characters;

  const columnCount = containerWidth > 0
    ? Math.max(1, Math.floor((containerWidth + CHAR_GRID_GAP) / (CHAR_CARD_MIN_WIDTH + CHAR_GRID_GAP)))
    : 4;
  const rowCount = allItems.length > 0 ? Math.ceil(allItems.length / columnCount) : 0;

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => containerRef.current,
    // estimateSize включает gap: следующий ряд начинается через CHAR_CARD_HEIGHT + CHAR_GRID_GAP
    estimateSize: () => CHAR_CARD_HEIGHT + CHAR_GRID_GAP,
    overscan: 2,
  });

  if (emptyAll) {
    return (
      <SectionEmptyState
        icon="char"
        title="Картотека пуста"
        description={onCreate ? 'Добавляйте персонажей, описывайте их внешность, характер и связи между ними' : 'В этой книге пока нет персонажей'}
      >
        {onCreate && <button onClick={onCreate} className="btn btn--primary"><Icon name="plus" size={13} /> Создать персонажа</button>}
      </SectionEmptyState>
    );
  }

  if (characters.length === 0) {
    return (
      <SectionEmptyState title="Ничего не найдено">
        {onClearFilter && (
          <button className="btn btn--ghost" onClick={onClearFilter}>Сбросить фильтры</button>
        )}
      </SectionEmptyState>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `20px ${CHAR_GRID_PADDING}px 28px` }}
    >
      <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const startIdx = virtualRow.index * columnCount;
          const rowItems = allItems.slice(startIdx, startIdx + columnCount);
          return (
            <div
              key={virtualRow.key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: CHAR_CARD_HEIGHT,
                transform: `translateY(${virtualRow.start}px)`,
                display: 'grid',
                gridTemplateColumns: `repeat(${columnCount}, 1fr)`,
                gap: CHAR_GRID_GAP,
              }}
            >
              {rowItems.map((item) =>
                item === null
                  ? <AddCard key="add" onCreate={onCreate!} />
                  : <CharacterCard key={item.id} character={item} mark={namesakeMark(item, all)} onSelect={onSelect} onDelete={onDelete} />
              )}
            </div>
          );
        })}
      </div>
      <div ref={sentinelRef} style={{ height: 1 }} />
      {loadingMore && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '16px 0' }}>
          <div className="page-spinner" style={{ width: 20, height: 20 }} />
        </div>
      )}
    </div>
  );
}

function CharacterCard({ character: c, mark, onSelect, onDelete }: { character: Character; mark: string; onSelect: (id: string) => void; onDelete?: (c: Character) => void }) {
  return (
    <div className="char-card-wrap">
      <button
        onClick={() => onSelect(c.id)}
        data-testid="character-card"
        data-focus-id={c.id}
        className="char-card"
      >
        <div className="char-card__portrait" style={{ background: ROLE_PORTRAIT_BG[c.role] }}>
          {c.avatar_url ? (
            <img
              src={c.avatar_url}
              alt={c.name}
              loading="lazy"
              decoding="async"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <span className="char-card__initials">
              {initialsFromName(c.name)}
            </span>
          )}
        </div>
        <div className="char-card__body">
          <div className="char-card__name">{c.name || 'Без имени'}</div>
          <div className="char-card__role" style={{ color: ROLE_COLOR[c.role] }}>
            {mark || ROLE_LABELS[c.role]}
          </div>
        </div>
      </button>
      {onDelete && (
        <button
          className="char-card__del"
          onClick={(e) => { e.stopPropagation(); onDelete(c); }}
          title="Удалить персонажа"
          aria-label="Удалить персонажа"
        >
          <Icon name="trash" size={14} />
        </button>
      )}
    </div>
  );
}

function AddCard({ onCreate }: { onCreate: () => void }) {
  return (
    <button onClick={onCreate} className="add-card">
      <Icon name="plus" size={15} />
      Добавить
    </button>
  );
}
