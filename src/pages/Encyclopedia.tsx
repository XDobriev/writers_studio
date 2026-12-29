import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import '../styles/encyclopedia.css';
import { ArticleEditor } from '../components/ArticleEditor';
import { ArticleList } from '../components/ArticleList';
import { BookLoadError } from '../components/BookLoadError';
import { BookNotFound } from '../components/BookNotFound';
import { Sidebar, WithMode } from '../components/Chrome';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Icon } from '../components/Icon';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { useAuth } from '../lib/auth';
import { roleInBook } from '../lib/collaborators';
import {
  articleCategories, filterArticles, isBlankArticle, type Article, type ArticlePatch, type CategoryFilter,
} from '../lib/encyclopedia';
import { isBookNotFound } from '../lib/errors';
import { plural } from '../lib/i18n';
import type { SeenText } from '../lib/longText';
import { isOfflineStoragePersistent, useOutboxBookItems } from '../lib/offlineStore';
import { useArticles, useBook, useMyCollaborations } from '../lib/queries';
import { useArticleMutations } from '../lib/useArticleMutations';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { useDiscardEmptyDraft } from '../lib/useDiscardEmptyDraft';
import { useErrorState } from '../lib/useErrorState';
import { useFocusAfterDelete } from '../lib/useModalFocus';
import { useResponsive } from '../lib/useResponsive';

type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

/** Раздел «Энциклопедия»: слева статьи по алфавиту, справа открытая. Уже 1024 px — что-то одно. */
export default function Encyclopedia() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { isMobile, isTablet: single } = useResponsive();
  const [search, setSearch] = useSearchParams();
  const { limits, ownerPlan } = useBookEntitlements(bookId);
  const { data: book, error: bookError } = useBook(bookId);
  const { data: loaded, error: articlesError } = useArticles(bookId);
  const { data: collaborations } = useMyCollaborations(user?.id);
  const readOnly = roleInBook(book, user?.id, collaborations) === 'viewer';

  const [filter, setFilter] = useState<CategoryFilter>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [toDelete, setToDelete] = useState<Article | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newId, setNewId] = useState<string | null>(null);
  const { error, setError, clearError } = useErrorState();
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(clearError, 4000);
    return () => clearTimeout(timer);
  }, [error, clearError]);

  // Набранное, но ещё не записанное, лежит поверх списка: перечитанный список не сотрёт его под курсором.
  const [unsaved, setUnsavedState] = useState<Record<string, ArticlePatch>>({});
  // То же без ожидания отрисовки: уходящей странице её уже не будет.
  const unsavedRef = useRef(unsaved);
  const setUnsaved = useCallback((next: Record<string, ArticlePatch>) => { unsavedRef.current = next; setUnsavedState(next); }, []);
  const articles = useMemo(
    () => loaded?.map((a) => (unsaved[a.id] ? { ...a, ...unsaved[a.id] } : a)),
    [loaded, unsaved],
  );

  const categories = useMemo(() => articleCategories(articles ?? []), [articles]);
  const hasUncategorized = categories.length > 0 && (articles ?? []).some((a) => !a.category);
  // Последняя статья категории ушла из неё — такого фильтра больше нет.
  const activeFilter: CategoryFilter =
    (filter.kind === 'named' && !categories.includes(filter.name)) || (filter.kind === 'none' && !hasUncategorized)
      ? { kind: 'all' }
      : filter;
  const filtered = filterArticles(articles ?? [], query, activeFilter);

  const articleParam = search.get('article');
  const active = articles?.find((a) => a.id === articleParam) ?? null;
  const openArticle = useCallback((id: string | null, replace = false) => {
    setSearch(id ? { article: id } : {}, { replace });
  }, [setSearch]);

  // Рядом со списком всегда открыта какая-то статья. Id в адресе: при правке названия порядок
  // меняется, и «первая в списке» стала бы другой прямо во время набора.
  const firstId = filtered[0]?.id;
  const creating = search.get('create') === 'true' && !readOnly;
  /** Удалили открытую статью — открыть соседнюю, а не первую в списке. */
  const nextIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (single || active || !firstId || creating) return;
    openArticle(nextIdRef.current ?? firstId, true);
    nextIdRef.current = undefined;
  }, [single, active, firstId, creating, openArticle]);
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useFocusAfterDelete(toDelete ? undefined : articles, createBtnRef);

  const mutationsRef = useRef<Pick<ReturnType<typeof useArticleMutations>, 'onUpdate' | 'patchLocal'> | null>(null);
  const { scheduleSave, flush, cancel } = useDebouncedSave<ArticlePatch>(
    async (id, patch, seen?: SeenText) => {
      setSaveState('saving');
      try {
        const { offline } = await mutationsRef.current!.onUpdate(id, patch, seen);
        setSaveState(offline ? 'offline' : 'saved');
        setUnsaved(withoutSaved(unsavedRef.current, id, patch));
      } catch (e) {
        setSaveState('error');
        setError(e);
        throw e;
      }
    },
    700,
    () => (bookId ? { kind: 'article_update', bookId } : null),
  );

  const mutations = useArticleMutations({
    bookId, userId: user?.id, articles, cancelSave: cancel, onError: setError, onPlanLimit: () => setShowUpgrade(true),
  });
  mutationsRef.current = mutations;
  const { onCreate, onDeleteConfirmed, onRenameCategory, patchLocal } = mutations;

  const change = (id: string, patch: ArticlePatch) => {
    const seen = patchLocal(id, patch);
    setUnsaved({ ...unsavedRef.current, [id]: { ...unsavedRef.current[id], ...patch } });
    setSaveState('saving');
    scheduleSave(id, patch, seen);
  };

  // Очередь ушла на сервер — «Сохранено локально» больше не правда.
  const hasQueued = useOutboxBookItems(bookId).some((it) => it.kind.startsWith('article_'));
  const hadQueuedRef = useRef(false);
  useEffect(() => {
    if (hadQueuedRef.current && !hasQueued) setSaveState((s) => (s === 'offline' ? 'saved' : s));
    hadQueuedRef.current = hasQueued;
  }, [hasQueued]);

  const activeId = active?.id ?? null;
  // Уже 1024 px нажатая строка и кнопка «назад» исчезают вместе с фокусом: переносим его на то, что открылось.
  const moveFocusRef = useRef<string | null>(null);
  useEffect(() => {
    const target = moveFocusRef.current;
    moveFocusRef.current = null;
    if (target) document.querySelector<HTMLElement>(target)?.focus();
  }, [activeId]);

  // Другая статья: дописать прежнюю и не показывать на новой чужое «Сохранено».
  const lastIdRef = useRef(activeId);
  useEffect(() => {
    if (lastIdRef.current === activeId) return;
    lastIdRef.current = activeId;
    setSaveState('idle');
    void flush();
  }, [activeId, flush]);

  const { markDraft } = useDiscardEmptyDraft({
    isViewing: (id) => activeId === id,
    isEmpty: (id) => {
      const draft = articles?.find((a) => a.id === id);
      return !!draft && isBlankArticle({ ...draft, ...unsavedRef.current[id] });
    },
    discard: (id) => onDeleteConfirmed(id).catch(setError),
  });

  const createNow = async () => {
    const created = await onCreate();
    if (!created) return;
    setFilter({ kind: 'all' });
    setQuery('');
    setNewId(created.id);
    markDraft(created.id);
    openArticle(created.id);
  };
  const handleCreate = () => {
    if (readOnly) return;
    if ((articles?.length ?? 0) >= limits.maxArticles) setShowUpgrade(true);
    else void createNow();
  };
  useCreateOnMount(handleCreate);

  if (!bookId) return <Navigate to="/books" replace />;
  if (isBookNotFound(bookError)) return <BookNotFound />;
  const loadError = (!book ? bookError : null) ?? (!articles ? articlesError : null);
  if (loadError) return <BookLoadError error={loadError} backTo={`/books/${bookId}`} backLabel="К книге" />;
  if (!book || !articles) {
    return <div className="as page-fill--center"><div className="page-spinner" /></div>;
  }

  const saveLabel: Record<SaveState, string> = {
    idle: '',
    saving: 'Сохранение…',
    saved: 'Сохранено',
    offline: isOfflineStoragePersistent() ? 'Сохранено локально' : 'Только в этой вкладке',
    error: 'Ошибка сохранения',
  };
  const subtitle = articles.length ? `${articles.length} ${plural(articles.length, 'статья', 'статьи', 'статей')}` : 'нет статей';
  const showArticle = !!active;
  const showList = !single || !showArticle;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
      <WithMode>
        <div className="as as-app" style={{ gridTemplateColumns: isMobile ? '1fr' : '260px 1fr' }}>
          {!isMobile && <Sidebar book={book} subtitle={subtitle}><></></Sidebar>}
          <main className="workspace-main">
            <div className="tb workspace-toolbar">
              <div className="collection-toolbar__title">
                {single && showArticle ? (
                  <button type="button" className="tb-btn" title="К списку статей" aria-label="К списку статей" onClick={() => { moveFocusRef.current = `[data-focus-id="${active.id}"]`; openArticle(null); }}>
                    <Icon name="arrows" size={16} />
                  </button>
                ) : isMobile && (
                  <button type="button" className="tb-btn" title="Навигация" aria-label="Навигация" onClick={() => setSidebarOpen(true)}>
                    <Icon name="panel" size={16} />
                  </button>
                )}
                <span className="en-heading">{single && active ? active.title.trim() || 'Без названия' : 'Энциклопедия'}</span>
              </div>
              <div className="workspace-toolbar__actions">
                {readOnly && <span className="chip">Только чтение</span>}
                {single && active && !readOnly && (
                  <button type="button" className="tb-btn" title="Удалить статью" aria-label="Удалить статью" onClick={() => setToDelete(active)}>
                    <Icon name="trash" size={16} />
                  </button>
                )}
                {showList && !readOnly && articles.length > 0 && (
                  <button ref={createBtnRef} type="button" className="btn btn--primary" onClick={handleCreate}>
                    <Icon name="plus" size={13} /> Новая статья
                  </button>
                )}
              </div>
            </div>

            {articles.length === 0 ? (
              <SectionEmptyState
                icon="encyclopedia"
                title="Что важно не забыть и не перепутать?"
                description={readOnly
                  ? 'В энциклопедии этой книги пока нет статей.'
                  : 'Заведите статью о том, что есть в вашей книге. Название подсветится в тексте глав, а описание откроется по наведению.'}
              >
                {!readOnly && (
                  <button ref={createBtnRef} type="button" className="btn btn--primary" onClick={handleCreate}>
                    <Icon name="plus" size={13} /> Новая статья
                  </button>
                )}
              </SectionEmptyState>
            ) : (
              <div className={'en-body' + (single ? ' en-body--single' : '')}>
                {showList && (
                  <ArticleList
                    articles={filtered}
                    activeId={activeId}
                    onSelect={(id) => {
                      if (single) moveFocusRef.current = '[aria-label="К списку статей"]';
                      openArticle(id);
                    }}
                    query={query}
                    onQuery={setQuery}
                    categories={categories}
                    hasUncategorized={hasUncategorized}
                    filter={activeFilter}
                    onFilter={setFilter}
                    onRenameCategory={readOnly ? undefined : async (from, to) => {
                      try {
                        await flush(); // начатая правка могла нести прежнюю категорию
                        const name = await onRenameCategory(from, to);
                        // Не записалась — повтор вернул бы статью в прежнюю категорию.
                        for (const [id, patch] of Object.entries(unsavedRef.current)) {
                          if (patch.category === from) change(id, { category: name });
                        }
                        setFilter({ kind: 'named', name });
                      } catch (e) {
                        setError(e);
                        throw e;
                      }
                    }}
                  />
                )}
                {active && (
                  <div className="en-scroll" key={active.id}>
                    <ArticleEditor
                      article={active}
                      categories={categories}
                      onChange={(patch) => change(active.id, patch)}
                      status={saveLabel[saveState]}
                      statusIsError={saveState === 'error'}
                      readOnly={readOnly}
                      isNew={active.id === newId}
                      onDelete={single || readOnly ? undefined : () => setToDelete(active)}
                    />
                  </div>
                )}
              </div>
            )}
          </main>
        </div>

        <ConfirmDialog
          open={!!toDelete}
          message={toDelete ? `Удалить «${toDelete.title.trim() || 'Без названия'}»? Это действие нельзя отменить.` : ''}
          onConfirm={async () => {
            const neighbourId = focusAfterDelete(toDelete!.id, filtered);
            if (!single) nextIdRef.current = neighbourId;
            await onDeleteConfirmed(toDelete!.id);
            setToDelete(null);
            if (single) openArticle(null, true);
          }}
          onCancel={() => setToDelete(null)}
        />
        <UpgradePrompt
          open={showUpgrade}
          feature="encyclopedia"
          ownerPlan={ownerPlan}
          onClose={() => setShowUpgrade(false)}
          onTrialActivated={() => { void createNow(); }}
        />
        <MobileSidebarDrawer open={sidebarOpen} onClose={() => setSidebarOpen(false)} book={book} subtitle={subtitle}><></></MobileSidebarDrawer>
      </WithMode>
      {error && (
        <div
          role="alert"
          tabIndex={0}
          className="toast toast--error"
          onClick={clearError}
          onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') clearError(); }}
        >
          {error}
        </div>
      )}
    </motion.div>
  );
}

/** Записанные поля больше не «поверх»; то, что успели набрать во время записи, остаётся. */
function withoutSaved(all: Record<string, ArticlePatch>, id: string, saved: ArticlePatch): Record<string, ArticlePatch> {
  const left = Object.fromEntries(
    Object.entries(all[id] ?? {}).filter(([field, value]) => saved[field as keyof ArticlePatch] !== value),
  );
  const { [id]: _done, ...rest } = all;
  return Object.keys(left).length ? { ...rest, [id]: left } : rest;
}
