import { useState, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense, type ReactNode, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toastVariants } from '../lib/motion';
import { useGoalToast } from '../lib/useGoalToast';
import { useKeyboardShortcuts } from '../lib/useKeyboardShortcuts';
import { useMobileDrawers } from '../lib/useMobileDrawers';
import { usePageHint } from '../lib/usePageHint';
import { useQueryClient } from '@tanstack/react-query';
import { useEditorLayout } from '../lib/useEditorLayout';
import { Icon } from './Icon';
import { ChapterNumberHint } from './ChapterNumberHint';
import { Sidebar } from './Chrome';
import { StatusBar } from './StatusBar';
import { RightPanel } from './RightPanel';
import { SAMPLE_PROSE, withDemoDictionary } from '../data/sample';
import { RichEditor, stripSoftHyphensFromHtml, type Editor } from './RichEditor';
import { EditorToolbar, ModeSegment, SearchButton } from './EditorToolbar';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import type { Book } from '../lib/supabase';
import { countChars, countWords, type ChapterMeta, type ChapterActions, type SaveState } from '../lib/chapters';
import { isQuietOffline, saveStatusLabel } from '../lib/saveStatus';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import type { ExternalTextSource } from '../lib/chapterSignal';
import type { DraftScene, DraftSceneActions } from '../lib/draftScenes';
import { ConvertDraftModal, DeleteDraftDialog, InsertDraftModal } from './DraftModals';
import { Skeleton } from './Skeleton';
import { useWritingStats } from '../lib/useWritingStats';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useAuth } from '../lib/auth';
import { useProfile, QUERY_KEYS, useAllCharacters, useArticles, useLocations, useMyCollaborations } from '../lib/queries';
import { roleInBook } from '../lib/collaborators';
import { PlaceMentionsContext } from '../lib/placeMentions';
import { useLocationHover } from '../lib/useLocationHover';
import { isAuthorElsewhere, isTouchScreen } from '../lib/newChapterFocus';
import { isCursorPlaced } from '../lib/useWritingPlace';
import { AddArticleContext, ArticleMentionsContext, type TextAnchor } from '../lib/articleMentions';
import { useMentionHover } from '../lib/useMentionHover';
import { useCharacterHover } from '../lib/useCharacterHover';
import { useAutoResize } from '../lib/useAutoResize';
import { useTypedValue } from '../lib/useTypedValue';
import { returnFocus, trapTab } from '../lib/useModalFocus';
const ArticleHoverCard = lazy(() => import('./ArticleHoverCard').then(m => ({ default: m.ArticleHoverCard })));
const NewArticlePopover = lazy(() => import('./NewArticlePopover').then(m => ({ default: m.NewArticlePopover })));
const LocationHoverCard = lazy(() => import('./LocationHoverCard').then(m => ({ default: m.LocationHoverCard })));
const CharacterHoverCard = lazy(() => import('./CharacterHoverCard').then(m => ({ default: m.CharacterHoverCard })));
import { addWordToDictionary, type Profile } from '../lib/profiles';
import { plural } from '../lib/i18n';

import type { Character } from '../lib/characters';
import type { RestoreHold } from '../lib/useChapterAutosave';

type Mode = 'studio' | 'left' | 'right' | 'page';

interface ChapterSheetProps {
  chapters: ReadonlyArray<{ id: string; title: string }>;
  chapter: ChapterMeta;
  content: string;
  contentReady?: boolean;
  onSeed?: () => void;
  onExternalText?: ExternalTextSource;
  onContentChange: (html: string) => void;
  onTitleChange: (title: string) => void;
  onEditor: (editor: Editor | null) => void;
  width: number | string;
  padding: string;
  userDictionary?: string[];
  onAddWord?: (word: string) => void;
  nextChapter?: ChapterMeta | null;
  onNextChapter?: () => void;
  characters?: Character[];
  highlightCharacters?: boolean;
  onMentionClick?: (characterId: string) => void;
}

interface ManuscriptSheetProps {
  id: string;
  title: string;
  titlePlaceholder?: string;
  titleAriaLabel?: string;
  /** Начало имени поля текста для программы чтения с экрана. */
  contentKind?: string;
  content: string;
  contentReady?: boolean;
  contentPlaceholder?: string;
  contentKey?: string;
  onSeed?: () => void;
  onExternalText?: ExternalTextSource;
  onContentChange: (html: string) => void;
  onTitleChange: (title: string) => void;
  onEditor: (editor: Editor | null) => void;
  width: number | string;
  padding: string;
  userDictionary?: string[];
  onAddWord?: (word: string) => void;
  characters?: Character[];
  highlightCharacters?: boolean;
  onMentionClick?: (characterId: string) => void;
  headerSlot?: React.ReactNode;
  /** Пояснение под названием. */
  /** Под названием; правка названия отсюда идёт через то же поле. */
  titleNote?: (setTitle: (title: string) => void) => React.ReactNode;
  footerSlot?: React.ReactNode;
}

function ManuscriptSheet({
  id,
  title,
  titlePlaceholder = 'Без названия',
  titleAriaLabel = 'Название главы',
  contentKind = 'Текст главы',
  content,
  contentReady = true,
  contentPlaceholder = 'Начните писать главу…',
  contentKey,
  onSeed,
  onExternalText,
  onContentChange,
  onTitleChange,
  onEditor,
  width,
  padding,
  userDictionary,
  onAddWord,
  characters,
  highlightCharacters,
  onMentionClick,
  headerSlot,
  titleNote,
  footerSlot,
}: ManuscriptSheetProps) {
  const typedTitle = useTypedValue(id, title, onTitleChange);
  const titleRef = useAutoResize(typedTitle.value);

  const handleSheetClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target === e.currentTarget || target?.classList.contains('sheet-body')) {
      e.currentTarget
        .querySelector<HTMLElement>('.sheet-body .tiptap[contenteditable="true"]:has(.is-editor-empty)')
        ?.focus();
      return;
    }

    const mention = target?.closest<HTMLElement>('.char-mention-first, .char-mention-subsequent');
    if (!mention) return;

    const charId = mention.getAttribute('data-char-id');
    if (!charId) return;

    const isFirst = mention.classList.contains('char-mention-first');
    const isModifier = e.altKey || e.ctrlKey || e.metaKey;
    const rect = mention.getBoundingClientRect();
    const clickedIndicator = isFirst && (e.clientX - rect.left <= 18);

    if (isModifier || clickedIndicator) {
      e.preventDefault();
      e.stopPropagation();
      onMentionClick?.(charId);
    }
  };

  return (
    <div className="sheet" style={{ width, padding }} onClick={handleSheetClick}>
      {headerSlot}
      <textarea
        ref={titleRef}
        className="sheet-title"
        rows={1}
        value={typedTitle.value}
        onChange={(e) => typedTitle.onChange(e.target.value.replace(/[\r\n]+/g, ' '))}
        onBlur={typedTitle.onBlur}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) e.preventDefault(); }}
        placeholder={titlePlaceholder}
        aria-label={titleAriaLabel}
        maxLength={200}
      />
      {titleNote?.(typedTitle.onChange)}
      <RichEditor
        value={content}
        onChange={onContentChange}
        contentKey={contentKey ?? id}
        contentReady={contentReady}
        onSeed={onSeed}
        onExternalText={onExternalText}
        loadingTone="paper"
        placeholder={contentPlaceholder}
        className="sheet-body"
        style={{ minHeight: 300 }}
        onEditor={onEditor}
        userDictionary={userDictionary}
        onAddWord={onAddWord}
        characters={characters}
        highlightCharacters={highlightCharacters}
        onMentionClick={onMentionClick}
        ariaLabel={`${contentKind} — ${title || 'Без названия'}`}
      />
      {footerSlot}
    </div>
  );
}

export interface DraftSceneBridgeBarProps {
  scene: DraftScene;
  chapters: ChapterMeta[];
  draftActions?: DraftSceneActions;
}

export function DraftSceneBridgeBar({
  scene,
  chapters,
  draftActions,
}: DraftSceneBridgeBarProps) {
  const [bridgeAction, setBridgeAction] = useState<'convert' | 'insert' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <>
      <div className="draft-scene-banner" role="region" aria-label="Панель черновика сцены">
        <div className="draft-scene-banner__meta">
          <span className="draft-scene-banner__icon" aria-hidden="true">
            <Icon name="feather" size={14} />
          </span>
          <span className="draft-scene-banner__title">
            Свободная сцена
          </span>
          <span className="draft-scene-banner__chip" aria-label={`Слов: ${scene.words}`}>
            {scene.words.toLocaleString('ru-RU')} {plural(scene.words, 'слово', 'слова', 'слов')}
          </span>
        </div>

        <div className="draft-scene-banner__actions">
          {draftActions?.onConvertDraftToChapter && (
            <button
              type="button"
              className="draft-scene-banner__btn"
              onClick={() => setBridgeAction('convert')}
            >
              <Icon name="book" size={13} />
              <span>Превратить в главу</span>
            </button>
          )}
          {draftActions?.onInsertDraftIntoChapter && chapters.length > 0 && (
            <button
              type="button"
              className="draft-scene-banner__btn"
              onClick={() => setBridgeAction('insert')}
            >
              <Icon name="plus" size={13} />
              <span>Вставить в существующую главу</span>
            </button>
          )}
          {draftActions?.onDeleteDraft && (
            <button
              type="button"
              className="draft-scene-banner__btn draft-scene-banner__btn--danger"
              onClick={() => setConfirmDelete(true)}
              title="Удалить черновик"
              aria-label="Удалить черновик"
            >
              <Icon name="trash" size={13} />
              <span>Удалить</span>
            </button>
          )}
        </div>
      </div>

      <ConvertDraftModal
        open={bridgeAction === 'convert'}
        chapters={chapters}
        onCancel={() => setBridgeAction(null)}
        onConfirm={(placement) => {
          setBridgeAction(null);
          void draftActions?.onConvertDraftToChapter?.(scene.id, placement);
        }}
      />

      <InsertDraftModal
        open={bridgeAction === 'insert' && chapters.length > 0}
        chapters={chapters}
        onCancel={() => setBridgeAction(null)}
        onConfirm={(targetId, pos) => {
          setBridgeAction(null);
          void draftActions?.onInsertDraftIntoChapter?.(scene.id, targetId, pos);
        }}
      />

      <DeleteDraftDialog
        scene={confirmDelete ? scene : null}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          draftActions?.onDeleteDraft?.(scene.id);
        }}
      />
    </>
  );
}

function ChapterSheet({
  chapter,
  chapters,
  content,
  contentReady,
  onSeed,
  onExternalText,
  onContentChange,
  onTitleChange,
  onEditor,
  width,
  padding,
  userDictionary,
  onAddWord,
  nextChapter,
  onNextChapter,
  characters,
  highlightCharacters,
  onMentionClick,
}: ChapterSheetProps) {
  const footerSlot = contentReady !== false && nextChapter && onNextChapter ? (
    <div style={{ display: 'flex', justifyContent: 'center', marginTop: 28 }}>
      <button type="button" className="btn btn--ghost sheet-next" onClick={onNextChapter}>
        Следующая глава: {nextChapter.title || 'Без названия'} <Icon name="chev" size={14} />
      </button>
    </div>
  ) : undefined;

  return (
    <ManuscriptSheet
      id={chapter.id}
      title={chapter.title}
      titlePlaceholder="Без названия"
      titleAriaLabel="Название главы"
      content={content}
      contentReady={contentReady}
      contentPlaceholder="Начните писать главу…"
      contentKey={chapter.id}
      onSeed={onSeed}
      onExternalText={onExternalText}
      onContentChange={onContentChange}
      onTitleChange={onTitleChange}
      onEditor={onEditor}
      width={width}
      padding={padding}
      userDictionary={userDictionary}
      onAddWord={onAddWord}
      characters={characters}
      highlightCharacters={highlightCharacters}
      onMentionClick={onMentionClick}
      footerSlot={footerSlot}
      titleNote={(setTitle) => <ChapterNumberHint key={chapter.id} chapterId={chapter.id} title={chapter.title} chapters={chapters} onRestore={setTitle} />}
    />
  );
}

interface DraftSceneSheetProps {
  scene: DraftScene;
  chapters: ChapterMeta[];
  /** Редактор получил текст этой сцены. */
  onSeed?: (scene: DraftScene) => void;
  /** false — текст сцены ещё может измениться (очередь с устройства не поднята). */
  contentReady?: boolean;
  onContentChange: (html: string) => void;
  onTitleChange: (title: string) => void;
  onEditor: (editor: Editor | null) => void;
  width: number | string;
  padding: string;
  userDictionary?: string[];
  onAddWord?: (word: string) => void;
  characters?: Character[];
  highlightCharacters?: boolean;
  onMentionClick?: (characterId: string) => void;
  draftActions?: DraftSceneActions;
}

export function DraftSceneSheet({
  scene,
  chapters,
  onSeed,
  contentReady = true,
  onContentChange,
  onTitleChange,
  onEditor,
  width,
  padding,
  userDictionary,
  onAddWord,
  characters,
  highlightCharacters,
  onMentionClick,
  draftActions,
}: DraftSceneSheetProps) {
  return (
    <div
      className="draft-scene-container"
      style={{
        width,
        maxWidth: 'min(100%, 760px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        flex: 1,
      }}
    >
      <DraftSceneBridgeBar
        scene={scene}
        chapters={chapters}
        draftActions={draftActions}
      />
      <ManuscriptSheet
        id={scene.id}
        title={scene.title}
        titlePlaceholder="Название сцены или фрагмента"
        titleAriaLabel="Название черновика"
        contentKind="Текст сцены"
        content={scene.content}
        contentReady={contentReady}
        contentPlaceholder="Набросайте сцену, диалог или мысль вне структуры глав…"
        contentKey={`draft-${scene.id}`}
        onSeed={() => onSeed?.(scene)}
        onContentChange={onContentChange}
        onTitleChange={onTitleChange}
        onEditor={onEditor}
        width="100%"
        padding={padding}
        userDictionary={userDictionary}
        onAddWord={onAddWord}
        characters={characters}
        highlightCharacters={highlightCharacters}
        onMentionClick={onMentionClick}
      />
    </div>
  );
}


interface EditorHybridProps {
  defaultMode?: Mode;
  book?: Book | null;
  chapters?: ChapterMeta[];
  activeChapter?: ChapterMeta | null;
  /** Главу из адреса ещё ищут в свежем списке (T-39). */
  chapterPending?: boolean;
  activeContent?: string;
  chapterActions?: ChapterActions;
  activeContentReady?: boolean;
  /** Редактор получил текст активной главы / свободной сцены. */
  onContentSeed?: () => void;
  onExternalText?: ExternalTextSource;
  onDraftSeed?: (scene: DraftScene) => void;
  activeDraftReady?: boolean;
  onContentChange?: (html: string) => void;
  onTitleChange?: (title: string) => void;
  draftScenes?: DraftScene[];
  activeDraft?: DraftScene | null;
  draftActions?: DraftSceneActions;
  onDraftContentChange?: (html: string) => void;
  onDraftTitleChange?: (title: string) => void;
  onGoalChange?: (goal: number) => void;
  saveState?: SaveState;
  savedAt?: Date | null;
  notices?: ReactNode;
  /** Вызывается по Ctrl+S — принудительный flush debounce */
  onSave?: () => void;
  /** Отменить pending-автосейв перед восстановлением версии (защита от затирания) */
  onBeforeRestore?: () => Promise<RestoreHold | void>;
  onRebase?: (chapterId: string, updatedAt: string, words?: number) => void;
  versionToast?: boolean;
  /** Демо-режим на /demo: скрывает share (данные не сохраняются). */
  demo?: boolean;
  /** Глава, которую открыли с клавиатуры или только что создали ещё до появления редактора: курсор встанет в её текст (B-52). */
  openedByKeyboard?: string | null;
}

export function EditorHybrid({
  defaultMode = 'studio',
  book,
  chapters,
  activeChapter,
  chapterPending = false,
  activeContent = '',
  activeContentReady = true,
  chapterActions,
  onContentSeed,
  onExternalText,
  onDraftSeed,
  activeDraftReady = true,
  onContentChange,
  onTitleChange,
  draftScenes,
  activeDraft = null,
  draftActions,
  onDraftContentChange,
  onDraftTitleChange,
  onGoalChange,
  saveState = 'idle',
  savedAt = null,
  notices,
  onSave,
  onBeforeRestore,
  onRebase,
  versionToast = false,
  demo = false,
  openedByKeyboard = null,
}: EditorHybridProps) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [focusMode, setFocusMode] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  // Новая глава или сцена открывается с начала: контейнер листа один на все и хранит прежнюю прокрутку.
  // До отрисовки: место, где автор остановился (F-32), найденное слово и вставленная сцена прокручивают позже и остаются в силе.
  const sheetWrapRef = useRef<HTMLDivElement>(null);
  const openSheetId = activeDraft?.id ?? activeChapter?.id;
  useLayoutEffect(() => {
    if (sheetWrapRef.current) sheetWrapRef.current.scrollTop = 0;
  }, [openSheetId]);
  // Незавершённая CSS-анимация (fill-mode: both) держит transform отличным от
  // none даже в покое — это создаёт containing block и клипует position:fixed
  // потомков (модалки/дропдауны) шириной панели. Снимаем animation после входа.
  const [rightPanelEntered, setRightPanelEntered] = useState(false);
  const restoreContent = useCallback((content: string) => {
    editor?.commands.setContent(stripSoftHyphensFromHtml(content), { emitUpdate: false });
  }, [editor]);
  const { isMobile, showLeft, showRight, rightAsDrawer, isPage, cols, sheetWidth, sheetPad, wrapPad } = useEditorLayout(mode);
  // «Студия» на планшете: правая панель выезжает по кнопке. «Фокус» (page) панелей не знает.
  const { sidebar, right } = useMobileDrawers(isMobile, rightAsDrawer);
  const rightIsDrawer = isMobile || rightAsDrawer;
  const mobileSidebarPanelRef = useRef<HTMLDivElement>(null);
  const mobileRightPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!right.isOpen) setRightPanelEntered(false);
  }, [right.isOpen]);

  // Мобильные drawer-ы (сайдбар/заметки) ниже дублируют разметку
  // MobileSidebarDrawer.tsx инлайново (см. CLAUDE.md sibling audit), но без
  // её a11y-кита — добавляем Escape + focus + Tab-трап здесь же, не трогая
  // сами Sidebar/RightPanel и не вынося в общий компонент (разный набор
  // пропов у sidebar vs right панели, вынос — отдельная задача).
  useEffect(() => {
    if (!sidebar.isOpen && !right.isOpen) return;
    const panel = sidebar.isOpen ? mobileSidebarPanelRef.current : mobileRightPanelRef.current;
    const prevFocus = document.activeElement as HTMLElement | null;
    panel?.focus();
    return () => returnFocus(prevFocus, panel);
    // Только isOpen: объекты sidebar/right новые на каждом рендере, и фокус прыгал бы из поля на панель.
  }, [sidebar.isOpen, right.isOpen]);
  useEscapeToClose(sidebar.isOpen || right.isOpen, () => {
    if (sidebar.isOpen) sidebar.close();
    if (right.isOpen) right.close();
  });

  const trapTabIn = (panelRef: React.RefObject<HTMLDivElement>) => (e: React.KeyboardEvent<HTMLElement>) => trapTab(e, panelRef.current);
  const isReal = Boolean(chapters);
  const firstOpenedBook = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (demo || !book || !activeChapter || activeDraft || !activeContentReady || !editor || editor.isDestroyed) return;
    if (firstOpenedBook.current === book.id) return;
    firstOpenedBook.current = book.id;
    if (!isMobile && chapters?.length === 1 && editor.isEmpty && document.activeElement === document.body) {
      editor.commands.focus('start', { scrollIntoView: false });
    } else if (isCursorPlaced(editor) && !isMobile && !isTouchScreen() && document.activeElement === document.body) {
      // Книга открылась на прежнем месте (F-32): можно сразу писать дальше.
      editor.commands.focus(null, { scrollIntoView: false });
    }
  }, [demo, book, activeChapter, activeDraft, activeContentReady, editor, isMobile, chapters]);

  // B-52: глава, открытая с клавиатуры, и новая глава переводят курсор в свой текст, как только он загружен.
  // Запрос живёт недолго и отменяется любым нажатием или касанием: фоновая загрузка фокус не перехватывает.
  const [textFocusFor, setTextFocusFor] = useState<string | null>(() => (isAuthorElsewhere() ? null : openedByKeyboard));
  useEffect(() => {
    if (!textFocusFor) return;
    const cancel = () => setTextFocusFor(null);
    const timer = window.setTimeout(cancel, 5000);
    document.addEventListener('keydown', cancel, true);
    document.addEventListener('pointerdown', cancel, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', cancel, true);
      document.removeEventListener('pointerdown', cancel, true);
    };
  }, [textFocusFor]);
  useEffect(() => {
    if (!textFocusFor || activeDraft || activeChapter?.id !== textFocusFor || !activeContentReady) return;
    if (!editor || editor.isDestroyed || editor.view.dom.getAttribute('data-content-key') !== textFocusFor) return;
    setTextFocusFor(null);
    editor.commands.focus('start', { scrollIntoView: false });
  }, [textFocusFor, activeDraft, activeChapter?.id, activeContentReady, editor]);
  const chapterActionsWithFocus = useMemo<ChapterActions | undefined>(
    () => chapterActions && {
      ...chapterActions,
      onOpenedByKeyboard: (id: string) => { chapterActions.onOpenedByKeyboard?.(id); setTextFocusFor(id); },
      onCreateChapter: chapterActions.onCreateChapter && (async () => {
        const from = document.activeElement;
        const id = await chapterActions.onCreateChapter?.();
        if (id && !isTouchScreen() && !isAuthorElsewhere(from)) setTextFocusFor(id);
        return id;
      }),
    },
    [chapterActions],
  );

  const nextChapter = (() => {
    if (!chapters || !activeChapter) return null;
    const idx = chapters.findIndex((c) => c.id === activeChapter.id);
    return idx !== -1 && idx < chapters.length - 1 ? chapters[idx + 1] : null;
  })();
  const writingStats = useWritingStats(demo ? undefined : book?.id, book?.imported_words ?? 0);
  // Слова открытой главы — по тексту на экране, как и знаки: список глав может отставать (B-50).
  const shownWords = useMemo(
    () => (activeContentReady ? countWords(activeContent) : undefined),
    [activeContent, activeContentReady],
  );
  const { isPro } = useBookEntitlements(demo ? undefined : book?.id);

  const { data: characters = [] } = useAllCharacters(book?.id);
  // Места карты: подсветка названий в тексте и карточка по наведению. В демо и места, и статьи даёт контекст.
  const { data: bookLocations } = useLocations(demo ? undefined : book?.id);
  const places = useMemo(() => bookLocations ?? [], [bookLocations]);
  // Статьи энциклопедии: то же самое.
  const { data: bookArticles } = useArticles(demo ? undefined : book?.id);
  const articles = useMemo(() => bookArticles ?? [], [bookArticles]);
  const [focusedChar, setFocusedChar] = useState<{ id: string; ts: number } | null>(null);

  // Правая панель в любом режиме и на любой ширине: шторкой или в ряду.
  const openRightPanel = useCallback(() => {
    if (rightIsDrawer) {
      right.open();
    } else if (!showRight) {
      setMode('right');
    }
  }, [rightIsDrawer, right, showRight, setMode]);

  const handleFocusCharacter = useCallback((charId: string) => {
    openRightPanel();
    setFocusedChar({ id: charId, ts: Date.now() });
  }, [openRightPanel]);

  // У уничтоженного редактора чтение view.dom бросает исключение и роняет всю страницу.
  const editorDom = editor && !editor.isDestroyed ? (editor.view.dom as HTMLElement) : null;
  const { shown: hoveredChar, onCardEnter, onCardLeave } = useCharacterHover(
    focusMode || isPage ? null : editorDom,
    characters,
  );

  const placeHover = useLocationHover(focusMode || isPage ? null : editorDom, places);
  const articleHover = useMentionHover(focusMode || isPage ? null : editorDom, articles, 'data-enc-id');

  const { user } = useAuth();
  const queryClient = useQueryClient();

  // «В энциклопедию» над выделением: не в демо, не читателю и только когда статьи уже известны —
  // иначе не проверить ни повтор, ни лимит.
  const { data: collaborations } = useMyCollaborations(demo ? undefined : user?.id);
  const role = roleInBook(book, user?.id, collaborations);
  const canAddArticle = !demo && !!bookArticles && (role === 'owner' || role === 'editor');
  const [newArticle, setNewArticle] = useState<{ title: string; anchor: TextAnchor } | null>(null);
  const addArticle = useCallback((title: string, anchor: TextAnchor) => setNewArticle({ title, anchor }), []);
  const closeNewArticle = useCallback(() => {
    setNewArticle(null);
    if (editor && !editor.isDestroyed) editor.commands.focus(null, { scrollIntoView: false });
  }, [editor]);
  const { data: profile } = useProfile(user?.id);
  const userDictionary = withDemoDictionary(profile?.user_dictionary ?? [], demo || !!book?.is_sample);

  const handleAddWord = useCallback(async (word: string) => {
    if (!user) return;
    const w = word.toLowerCase();
    queryClient.setQueryData(QUERY_KEYS.profile(user.id), (old: Profile | null | undefined) => {
      if (!old) return old;
      const dict = old.user_dictionary ?? [];
      if (dict.includes(w)) return old;
      return { ...old, user_dictionary: [...dict, w] };
    });
    await addWordToDictionary(user.id, w);
  }, [user, queryClient]);

  const { showNoteForm, resetShowNoteForm } = useKeyboardShortcuts({
    onSave,
    chapterActions: chapterActionsWithFocus,
    chapters,
    activeChapter,
    isReal,
    setMode,
    openRightPanel,
    focusChapterList: () => {
      if (isMobile) { sidebar.open(); return; }
      document.querySelector<HTMLElement>('nav[aria-label="Главы книги"] .sb-item--on')?.focus();
    },
  });

  useEffect(() => {
    if (saveState !== 'error' || !onSave) return;
    window.addEventListener('online', onSave);
    return () => window.removeEventListener('online', onSave);
  }, [saveState, onSave]);

  const online = useOnlineStatus();
  const { visible: showPageHint, dismiss: dismissPageHint } = usePageHint(isPage);

  // Escape выходит из режима «Фокус» (B-55).
  // Открытые поверх меню и окна забирают клавишу раньше (defaultPrevented).
  useEffect(() => {
    if (!isPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setMode('studio');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPage]);

  const dailyGoal = book?.daily_goal ?? 0;
  const { toast: goalToast } = useGoalToast({ todayWords: writingStats.todayWords, dailyGoal, isLoading: writingStats.isLoading });

  return (
    <PlaceMentionsContext.Provider value={places}>
    <ArticleMentionsContext.Provider value={articles}>
    <AddArticleContext.Provider value={canAddArticle ? addArticle : null}>
    <div className="as" style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--bg)', position: 'relative' }}>
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: cols, overflow: 'hidden' }}>
      {showLeft && (
        <div style={{ animation: 'fade-in 0.15s cubic-bezier(0.22, 1, 0.36, 1) both', display: 'contents' }}>
          <Sidebar
            book={book}
            chapters={chapters}
            activeChapterId={activeDraft ? null : (activeChapter?.id ?? null)}
            chapterActions={chapterActionsWithFocus}
            draftScenes={draftScenes}
            activeDraftId={activeDraft?.id ?? null}
            draftActions={draftActions}
            demo={demo}
          />
        </div>
      )}

      <main className={focusMode ? 'focus-mode' : undefined} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: 'var(--bg)', position: 'relative', overflow: 'hidden' }}>
        {isMobile && !isPage && (
          <div style={{ display: 'flex', alignItems: 'center', height: 44, padding: '0 12px', gap: 8, borderBottom: '1px solid var(--border-soft)', background: 'var(--bg)', flexShrink: 0 }}>
            <button
              type="button"
              className="tb-btn"
              onClick={sidebar.open}
              title="Главы"
              aria-label="Главы"
              style={{ flexShrink: 0 }}
            >
              <Icon name="panel" size={16} />
            </button>
            {(activeDraft || activeChapter) && (
              <span style={{ font: '500 var(--fs-ui) var(--font-serif)', color: 'var(--ink)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {(activeDraft ? activeDraft.title : activeChapter?.title) || 'Без названия'}
              </span>
            )}
            {!demo && <SearchButton />}
            {isReal && (
              <button
                type="button"
                className={'tb-btn' + (right.isOpen ? ' tb-btn--on' : '')}
                onClick={() => right.isOpen ? right.close() : right.open()}
                title="Заметки и версии"
                aria-label="Заметки и версии"
                style={{ flexShrink: 0 }}
              >
                <Icon name="note" size={16} />
              </button>
            )}
            <button
              type="button"
              className="tb-btn"
              onClick={() => setMode('page')}
              title="Фокус — чистый лист"
              aria-label="Фокус — чистый лист"
              style={{ flexShrink: 0 }}
            >
              <Icon name="focus" size={16} />
            </button>
          </div>
        )}
        {isPage ? (
          isMobile ? (
            <div style={{ display: 'flex', alignItems: 'center', height: 44, padding: '0 12px', gap: 8, borderBottom: '1px solid var(--border-soft)', background: 'var(--bg)', flexShrink: 0 }}>
              <button
                type="button"
                className="tb-btn"
                onClick={sidebar.open}
                title="Главы"
                aria-label="Главы"
                style={{ flexShrink: 0 }}
              >
                <Icon name="panel" size={16} />
              </button>
              {activeChapter && (
                <span style={{ font: '500 var(--fs-ui) var(--font-serif)', color: 'var(--ink)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeChapter.title || 'Без названия'}
                </span>
              )}
              {!demo && <SearchButton />}
              <button
                type="button"
                className="tb-btn tb-btn--on"
                onClick={() => setMode('studio')}
                title="Выйти из режима «Фокус»"
                aria-label="Выйти из режима «Фокус»"
                style={{ flexShrink: 0 }}
              >
                <Icon name="focus" size={16} />
              </button>
            </div>
          ) : (
            <div style={{ height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '0 16px', borderBottom: '1px solid var(--border-soft)', background: 'var(--bg)' }}>
              {!demo && <SearchButton />}
              <ModeSegment mode={mode} setMode={setMode} />
            </div>
          )
        ) : (
          <EditorToolbar
            editor={editor}
            mode={mode}
            setMode={setMode}
            variant="studio"
            showModes={!isMobile}
            search={!demo}
            isMobile={isMobile}
            onToggleRight={rightAsDrawer && isReal ? () => (right.isOpen ? right.close() : right.open()) : undefined}
            rightOpen={right.isOpen}
          />
        )}

        {notices}

        {showPageHint && (
          <div
            style={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '7px 20px',
              background: 'var(--surface)',
              borderBottom: '1px solid var(--border-soft)',
            }}
          >
            <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', flex: 1 }}>
              Фокус — чистый лист без боковых панелей. Для структуры и заметок переключитесь в другой режим, выход — Esc.
            </span>
            <button
              className="tap-area"
              onClick={dismissPageHint}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--accent)',
                font: '500 var(--fs-sm) var(--font-ui)',
                cursor: 'pointer',
                padding: '2px 6px',
                borderRadius: 'var(--r-1)',
                flexShrink: 0,
              }}
            >
              Понятно
            </button>
          </div>
        )}

        <div ref={sheetWrapRef} className="sheet-wrap" style={{ padding: wrapPad }}>
          {isReal ? (
            activeDraft ? (
              <DraftSceneSheet
                scene={activeDraft}
                chapters={chapters ?? []}
                onSeed={onDraftSeed}
                contentReady={activeDraftReady}
                onContentChange={(html) => onDraftContentChange?.(html)}
                onTitleChange={(title) => onDraftTitleChange?.(title)}
                onEditor={setEditor}
                width={sheetWidth}
                padding={sheetPad}
                userDictionary={userDictionary}
                onAddWord={handleAddWord}
                characters={characters}
                highlightCharacters={!focusMode && !isPage}
                onMentionClick={handleFocusCharacter}
                draftActions={draftActions}
              />
            ) : activeChapter ? (
              <ChapterSheet
                chapter={activeChapter}
                chapters={chapters ?? []}
                content={activeContent}
                contentReady={activeContentReady}
                onSeed={onContentSeed}
                onExternalText={onExternalText}
                onContentChange={(html) => onContentChange?.(html)}
                onTitleChange={(title) => onTitleChange?.(title)}
                onEditor={setEditor}
                width={sheetWidth}
                padding={sheetPad}
                userDictionary={userDictionary}
                onAddWord={handleAddWord}
                nextChapter={nextChapter}
                onNextChapter={nextChapter ? () => chapterActions?.onSelectChapter?.(nextChapter.id) : undefined}
                characters={characters}
                highlightCharacters={!focusMode && !isPage}
                onMentionClick={handleFocusCharacter}
              />
            ) : chapterPending || chapters?.length !== 0 ? (
              // Глава ещё ищется в свежем списке или вот-вот откроется: «глав нет» писать нельзя.
              <div className="sheet" style={{ width: sheetWidth, padding: sheetPad }} aria-busy="true">
                <Skeleton tone="paper" lines={9} height={14} gap={18} widths={[96, 100, 100, 58, 96, 100, 100, 100, 42]} />
              </div>
            ) : (
              <div className="sheet" style={{ width: sheetWidth, padding: sheetPad, color: 'var(--paper-ink-2)', textAlign: 'center' }}>
                <div style={{ font: '500 var(--fs-title) var(--font-serif)', color: 'var(--paper-ink)', marginBottom: 8 }}>Глав пока нет.</div>
                <div style={{ marginBottom: 18, fontSize: 'var(--fs-ui)' }}>Создайте первую главу — она появится в боковой панели.</div>
                <button className="btn btn--primary" onClick={chapterActionsWithFocus?.onCreateChapter}>
                  <Icon name="plus" size={14} /> Новая глава
                </button>
              </div>
            )
          ) : (
            <div className="sheet" style={{ width: sheetWidth, padding: sheetPad }} dangerouslySetInnerHTML={{ __html: SAMPLE_PROSE }} />
          )}
        </div>

      </main>

      {showRight && (
        <div style={{ animation: 'fade-in 0.15s cubic-bezier(0.22, 1, 0.36, 1) both', display: 'contents' }}>
          <RightPanel
            bookId={book?.id}
            chapterId={activeChapter?.id}
            chapterTitle={activeChapter?.title}
            userId={user?.id ?? book?.user_id ?? activeChapter?.user_id}
            currentContent={activeContent}
            isPro={isPro}
            onRestoreContent={restoreContent}
            onBeforeRestore={onBeforeRestore}
            onRebase={onRebase}
            showNoteForm={showNoteForm}
            onNoteFormClose={resetShowNoteForm}
            demo={demo}
            focusedCharacterId={focusedChar?.id}
            focusedCharacterTs={focusedChar?.ts}
            isDraft={Boolean(activeDraft)}
            draftId={activeDraft?.id}
          />
        </div>
      )}
      </div>

      {!isPage && (
        isReal ? (
          <StatusBar
            words={activeDraft ? activeDraft.words : (shownWords ?? activeChapter?.words ?? 0)}
            chars={(activeDraft ? activeDraftReady : activeContentReady) ? countChars(activeDraft ? activeDraft.content : activeContent) : undefined}
            statusLabel={demo ? 'Демо не сохраняется' : saveStatusLabel(saveState, savedAt, undefined, online)}
            saveState={isQuietOffline(saveState, online) ? 'offline' : saveState}
            todayWords={writingStats.pending ? null : writingStats.todayWords}
            goalWords={book?.daily_goal ?? 1000}
            streak={writingStats.streak}
            bookTitle={book?.title}
            totalWords={chapters?.reduce((sum, c) => sum + (c.words ?? 0), 0)}
            onGoalChange={onGoalChange}
            focusMode={focusMode}
            onToggleFocusMode={() => setFocusMode(f => !f)}
          />
        ) : (
          <StatusBar />
        )
      )}

      {isMobile && sidebar.isOpen && (
        <>
          <div
            role="presentation"
            onClick={sidebar.close}
            style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 'calc(var(--z-drawer) - 1)' }}
          />
          <div
            ref={mobileSidebarPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Навигация"
            tabIndex={-1}
            onKeyDown={trapTabIn(mobileSidebarPanelRef)}
            className="as"
            style={{ position: 'fixed', top: 0, left: 0, width: 280, height: '100%', zIndex: 'var(--z-drawer)', boxShadow: 'var(--shadow-drawer-left)', outline: 'none' }}
          >
            <Sidebar
              book={book}
              chapters={chapters}
              activeChapterId={activeDraft ? null : (activeChapter?.id ?? null)}
              chapterActions={chapterActionsWithFocus ? {
                ...chapterActionsWithFocus,
                onSelectChapter: (id) => { chapterActionsWithFocus.onSelectChapter?.(id); sidebar.close(); },
                onCreateChapter: chapterActionsWithFocus.onCreateChapter && (() => { sidebar.close(); return chapterActionsWithFocus.onCreateChapter?.(); }),
              } : undefined}
              draftScenes={draftScenes}
              activeDraftId={activeDraft?.id ?? null}
              draftActions={draftActions ? {
                ...draftActions,
                onCreateDraft: draftActions.onCreateDraft ? () => { draftActions.onCreateDraft?.(); sidebar.close(); } : undefined,
                onSelectDraft: (id) => { draftActions.onSelectDraft?.(id); sidebar.close(); },
              } : undefined}
              demo={demo}
            />
          </div>
        </>
      )}

      {rightIsDrawer && right.isOpen && (
        <>
          <div
            role="presentation"
            onClick={right.close}
            style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 'calc(var(--z-drawer) - 1)' }}
          />
          <div
            ref={mobileRightPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Заметки и версии"
            tabIndex={-1}
            onKeyDown={trapTabIn(mobileRightPanelRef)}
            onAnimationEnd={() => setRightPanelEntered(true)}
            style={{ position: 'fixed', top: 0, right: 0, width: 300, maxWidth: '90vw', height: '100%', zIndex: 'var(--z-drawer)', boxShadow: 'var(--shadow-drawer-right)', animation: rightPanelEntered ? 'none' : 'panel-enter-right 0.22s cubic-bezier(0.22, 1, 0.36, 1) both', outline: 'none' }}
          >
            <RightPanel
              bookId={book?.id}
              chapterId={activeChapter?.id}
              chapterTitle={activeChapter?.title}
              userId={user?.id ?? book?.user_id ?? activeChapter?.user_id}
              currentContent={activeContent}
              isPro={isPro}
              onRestoreContent={restoreContent}
              onBeforeRestore={onBeforeRestore}
              onRebase={onRebase}
              showNoteForm={showNoteForm}
              onNoteFormClose={resetShowNoteForm}
              demo={demo}
              focusedCharacterId={focusedChar?.id}
              focusedCharacterTs={focusedChar?.ts}
              isDraft={Boolean(activeDraft)}
              draftId={activeDraft?.id}
            />
          </div>
        </>
      )}

      {newArticle && book?.id && (
        <Suspense fallback={null}>
          <NewArticlePopover
            bookId={book.id}
            articles={articles}
            title={newArticle.title}
            anchor={newArticle.anchor}
            onClose={closeNewArticle}
          />
        </Suspense>
      )}

      {articleHover.shown && book?.id && !newArticle && !hoveredChar && !placeHover.shown && (
        <Suspense fallback={null}>
          <ArticleHoverCard
            state={articleHover.shown}
            bookId={book.id}
            onMouseEnter={articleHover.onCardEnter}
            onMouseLeave={articleHover.onCardLeave}
          />
        </Suspense>
      )}

      {placeHover.shown && book?.id && !hoveredChar && (
        <Suspense fallback={null}>
          <LocationHoverCard
            state={placeHover.shown}
            bookId={book.id}
            onMouseEnter={placeHover.onCardEnter}
            onMouseLeave={placeHover.onCardLeave}
          />
        </Suspense>
      )}

      {hoveredChar && book?.id && (
        <Suspense fallback={null}>
          <CharacterHoverCard
            state={hoveredChar}
            bookId={book.id}
            onMouseEnter={onCardEnter}
            onMouseLeave={onCardLeave}
          />
        </Suspense>
      )}

      <AnimatePresence>
        {goalToast && (
          <motion.div
            variants={toastVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{
              position: 'fixed',
              bottom: 'calc(52px + env(safe-area-inset-bottom, 0px))',
              right: 20,
              zIndex: 'var(--z-drawer)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 16px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--r-10)',
              boxShadow: 'var(--shadow-pop)',
              font: '400 var(--fs-ui) var(--font-ui)',
              color: 'var(--ink)',
              pointerEvents: 'none',
            }}
          >
            <span style={{ fontSize: 'var(--fs-lg)' }}>{goalToast === 'exceeded' ? '💪' : '🎉'}</span>
            <span>
              {goalToast === 'exceeded'
                ? `Превысил цель! +${writingStats.todayWords.toLocaleString('ru')} ${plural(writingStats.todayWords, 'слово', 'слова', 'слов')} сегодня`
                : `Цель дня достигнута! +${writingStats.todayWords.toLocaleString('ru')} ${plural(writingStats.todayWords, 'слово', 'слова', 'слов')}`}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {versionToast && (
          <motion.div
            variants={toastVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{
              position: 'fixed',
              bottom: goalToast ? 'calc(100px + env(safe-area-inset-bottom, 0px))' : 'calc(52px + env(safe-area-inset-bottom, 0px))',
              right: 20,
              zIndex: 'var(--z-drawer)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 14px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--r-10)',
              boxShadow: 'var(--shadow-pop)',
              font: '400 var(--fs-sm) var(--font-ui)',
              color: 'var(--ink-3)',
              pointerEvents: 'none',
            }}
          >
            <span style={{ fontSize: 'var(--fs-ui)', opacity: 0.7 }}>◷</span>
            <span>Снимок сохранён</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </AddArticleContext.Provider>
    </ArticleMentionsContext.Provider>
    </PlaceMentionsContext.Provider>
  );
}
