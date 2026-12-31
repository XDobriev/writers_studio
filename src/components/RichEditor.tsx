import { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo, useContext } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Icon } from './Icon';
import { SpellerCredit } from './SpellerCredit';
import { SpellcheckOffer } from './SpellcheckOffer';
import { Skeleton } from './Skeleton';
import { ImageAltField } from './ImageAltField';
import { NodeSelection } from '@tiptap/pm/state';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { Extension, textInputRule } from '@tiptap/core';
import { Placeholder } from '@tiptap/extension-placeholder';
import { LanguageTool, LT_KEY } from '../extensions/LanguageTool';
import { Hyphenation, HYPH_KEY, buildHyphenationDecos, collectExclusions } from '../extensions/Hyphenation';
import Focus from '@tiptap/extension-focus';
import {
  CharacterHighlight,
  CHARACTER_HIGHLIGHT_KEY,
  findCharacterDecorations,
  findCharacterMatches,
} from '../extensions/CharacterHighlight';
import { LocationHighlight, LOCATION_HIGHLIGHT_KEY, findLocationDecorations, findLocationMatches } from '../extensions/LocationHighlight';
import { ArticleHighlight, ARTICLE_HIGHLIGHT_KEY, findArticleDecorations, findArticleMatches } from '../extensions/ArticleHighlight';
import { PlaceMentionsContext } from '../lib/placeMentions';
import { AddArticleContext, ArticleMentionsContext, articleTitleFromSelection } from '../lib/articleMentions';
import type { Character } from '../lib/characters';
import { DecorationSet } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { Location } from '../lib/locations';
import { replaceKeepingCursor } from '../lib/replaceKeepingCursor';
import type { ExternalTextSource } from '../lib/chapterSignal';
import { SearchHighlight } from '../extensions/SearchHighlight';
import { SmartQuotes } from '../extensions/SmartQuotes';
import { parseSceneText } from '../lib/pasteScenes';
import { useSearchJump } from '../lib/useSearchJump';
import { useWritingPlace } from '../lib/useWritingPlace';
import { clickIntoText } from '../lib/clickIntoText';
import { editorSchemaExtensions } from '../lib/editorSchema';
import { stripSoftHyphensFromHtml, stripSoftHyphensFromText } from '../lib/softHyphens';
import { keepSpaces, loosenSpaces } from '../lib/keepSpaces';

export type { Editor };
export { stripSoftHyphensFromHtml, stripSoftHyphensFromText };

// `- ` (дефис + пробел) → `— ` везде в тексте.
// Дефис в словах (кому-то, из-за) пробелом не окружён — ложных срабатываний нет.
const EmDashRules = Extension.create({
  name: 'emDashRules',
  addInputRules() {
    return [textInputRule({ find: /- $/, replace: '— ' })];
  },
});

/** Имена героев и названия мест в тексте: статья энциклопедии с тем же словом им уступает. */
const heroesAndPlaces = (doc: PmNode, characters: Character[], places: Location[]) =>
  [...findCharacterMatches(doc, characters), ...findLocationMatches(doc, places)].map((m) => ({ from: m.pmFrom, to: m.pmTo }));

const TEXT_COLORS = [
  { label: 'По умолчанию', value: '',        bg: null      },
  { label: 'Красный',      value: '#ef4444', bg: '#ef4444' },
  { label: 'Оранжевый',    value: '#f97316', bg: '#f97316' },
  { label: 'Зелёный',      value: '#22c55e', bg: '#22c55e' },
  { label: 'Синий',        value: '#3b82f6', bg: '#3b82f6' },
  { label: 'Фиолетовый',   value: '#8b5cf6', bg: '#8b5cf6' },
  { label: 'Розовый',      value: '#ec4899', bg: '#ec4899' },
];

const FMT = [
  { name: 'bold',      icon: 'bold'      as const, label: 'Жирный' },
  { name: 'italic',    icon: 'italic'    as const, label: 'Курсив' },
  { name: 'underline', icon: 'underline' as const, label: 'Подчёркнутый' },
  { name: 'strike',    icon: 'strike'    as const, label: 'Зачёркнутый' },
];

interface RichEditorProps {
  value: string;
  onChange: (html: string) => void;
  contentKey: string;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  attributesStyle?: string;
  onEditor?: (editor: Editor | null) => void;
  userDictionary?: string[];
  onAddWord?: (word: string) => void;
  /**
   * Готов ли контент главы (данные загрузились). Пока false — редактор считается
   * незасеянным: значение из `value` будет применено, как только контент придёт.
   * По умолчанию true (для сёрфейсов, где контент приходит вместе с монтированием).
   */
  contentReady?: boolean;
  /** Редактор получил готовый `value` (один раз на инстанс): то, что теперь видит автор. */
  onSeed?: () => void;
  onExternalText?: ExternalTextSource;
  /** Тон заглушки, пока `contentReady === false`: `paper` — на светлом листе главы. */
  loadingTone?: 'surface' | 'paper';
  /** Персонажи книги для умной подсветки */
  characters?: Character[];
  /** Включена ли подсветка персонажей (выключается в режиме «Фокус» и при подсветке абзаца) */
  highlightCharacters?: boolean;
  /** Клик по индикатору или Alt+клик по упоминанию персонажа */
  onMentionClick?: (characterId: string) => void;
  /** Имя поля текста для программы чтения с экрана. */
  ariaLabel?: string;
}

export function RichEditor({
  value,
  onChange,
  contentKey,
  placeholder,
  className,
  style,
  attributesStyle,
  onEditor,
  userDictionary,
  onAddWord,
  contentReady = true,
  onSeed,
  onExternalText,
  loadingTone = 'surface',
  characters,
  highlightCharacters = true,
  onMentionClick,
  ariaLabel,
}: RichEditorProps) {
  const dictRef = useRef<string[]>(userDictionary ?? []);
  useEffect(() => { dictRef.current = userDictionary ?? []; }, [userDictionary]);

  const charsRef = useRef<Character[]>(characters ?? []);
  useEffect(() => { charsRef.current = characters ?? []; }, [characters]);

  const highlightEnabledRef = useRef<boolean>(highlightCharacters !== false);
  useEffect(() => { highlightEnabledRef.current = highlightCharacters !== false; }, [highlightCharacters]);

  const places = useContext(PlaceMentionsContext);
  const placesRef = useRef(places);
  useEffect(() => { placesRef.current = places; }, [places]);

  const articles = useContext(ArticleMentionsContext);
  const articlesRef = useRef(articles);
  useEffect(() => { articlesRef.current = articles; }, [articles]);

  const onMentionClickRef = useRef(onMentionClick);
  useEffect(() => { onMentionClickRef.current = onMentionClick; }, [onMentionClick]);

  const langToolExt = useMemo(
    () => LanguageTool.configure({ getDict: () => dictRef.current }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey],
  );

  const hyphenationExt = useMemo(
    () => Hyphenation.configure({
      getCharacters: () => charsRef.current,
      getLocations: () => placesRef.current,
      getArticles: () => articlesRef.current,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey],
  );

  const charHighlightExt = useMemo(
    () => CharacterHighlight.configure({
      getCharacters: () => charsRef.current,
      getEnabled: () => highlightEnabledRef.current,
      // Без обработчика расширение не перехватывает клик по метке.
      onMentionClick: onMentionClickRef.current ? (id) => onMentionClickRef.current?.(id) : undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey],
  );

  const placeHighlightExt = useMemo(
    () => LocationHighlight.configure({
      getLocations: () => placesRef.current,
      getEnabled: () => highlightEnabledRef.current,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey],
  );

  const articleHighlightExt = useMemo(
    () => ArticleHighlight.configure({
      getArticles: () => articlesRef.current,
      getTaken: (doc) => heroesAndPlaces(doc, charsRef.current, placesRef.current),
      getEnabled: () => highlightEnabledRef.current,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey],
  );

  const editor = useEditor({
    extensions: [
      ...editorSchemaExtensions(),
      EmDashRules,
      SmartQuotes,
      Placeholder.configure({ placeholder: placeholder ?? 'Начните писать…' }),
      Focus.configure({ className: 'has-focus', mode: 'shallowest' }),
      charHighlightExt,
      placeHighlightExt,
      articleHighlightExt,
      hyphenationExt,
      langToolExt,
      SearchHighlight,
    ],
    content: stripSoftHyphensFromHtml(value || ''),
    editorProps: {
      attributes: {
        class: 'tiptap',
        // Чей это текст: по метке редактор прежней главы не принимают за редактор открытой (B-52).
        'data-content-key': contentKey,
        style: attributesStyle ?? 'outline:none;',
        spellcheck: 'false',
      },
      transformPastedText: stripSoftHyphensFromText,
      transformPastedHTML: stripSoftHyphensFromHtml,
      clipboardTextParser: parseSceneText,
      // ProseMirror помечает Escape обработанным, и страница не выходила из «Фокуса», пока курсор в тексте (B-55).
      handleDOMEvents: {
        keydown: (_view, event) => event.key === 'Escape' && !event.isComposing,
        mousedown: clickIntoText,
      },
    },
    onUpdate: ({ editor, transaction }) => {
      // Служебная транзакция (подсветка, курсор) текст не меняла: пустой абзац за списком или цитатой,
      // который плагин дописал следом, — не правка автора и не повод сохранять главу.
      if (!transaction.docChanged) return;
      onChange(keepSpaces(stripSoftHyphensFromHtml(editor.getHTML())));
    },
  }, [contentKey]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const isEnabled = highlightCharacters !== false;
    const decos = isEnabled
      ? findCharacterDecorations(editor.state.doc, charsRef.current)
      : DecorationSet.empty;
    editor.view.dispatch(editor.state.tr.setMeta(CHARACTER_HIGHLIGHT_KEY, decos));

    const exclusions = isEnabled
      ? [
        ...heroesAndPlaces(editor.state.doc, charsRef.current, placesRef.current),
        ...findArticleMatches(editor.state.doc, articlesRef.current).map((m) => ({ from: m.pmFrom, to: m.pmTo })),
      ]
      : [];
    const hyphDecos = buildHyphenationDecos(editor.state.doc, exclusions);
    editor.view.dispatch(editor.state.tr.setMeta(HYPH_KEY, hyphDecos));
  }, [characters, places, articles, highlightCharacters, editor]);

  // Места подгружаются после редактора и меняются на карте: пересчитываем подсветку.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const decos = highlightCharacters !== false ? findLocationDecorations(editor.state.doc, places) : DecorationSet.empty;
    editor.view.dispatch(editor.state.tr.setMeta(LOCATION_HIGHLIGHT_KEY, decos));
  }, [editor, places, highlightCharacters]);

  // Герои и места тоже в зависимостях: они занимают слова, и статья уступает.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const { doc } = editor.state;
    const decos = highlightCharacters !== false && articles.length
      ? findArticleDecorations(doc, articles, heroesAndPlaces(doc, characters ?? [], places))
      : DecorationSet.empty;
    editor.view.dispatch(editor.state.tr.setMeta(ARTICLE_HIGHLIGHT_KEY, decos));
  }, [editor, characters, places, articles, highlightCharacters]);

  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  // Имя поля для программы чтения с экрана (B-55). Название главы меняется без пересоздания редактора.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !ariaLabel) return;
    const { dom } = editor.view;
    dom.setAttribute('role', 'textbox');
    dom.setAttribute('aria-multiline', 'true');
    dom.setAttribute('aria-label', ariaLabel);
  }, [editor, ariaLabel]);

  // Посев реального контента главы ровно один раз на инстанс редактора.
  // Сбрасывается при пересоздании редактора (смена главы через contentKey) и когда
  // contentReady снова false: текст переписали мимо редактора, его надо взять заново.
  const seededRef = useRef(false);
  // Какой инстанс уже получил текст: переходу из поиска нужен не пустой редактор.
  const [seededEditor, setSeededEditor] = useState<Editor | null>(null);
  useEffect(() => { seededRef.current = false; }, [editor]);
  useEffect(() => { if (!contentReady) seededRef.current = false; }, [contentReady]);
  const restorePlace = useWritingPlace(editor, seededEditor);
  const onSeedRef = useRef(onSeed);
  onSeedRef.current = onSeed;

  // Гонка загрузки: редактор может смонтироваться пустым ДО того, как придёт
  // сохранённый контент главы (deep-link / keyboard-nav / медленная сеть).
  // Пользователь успевает нажать клавишу → editor.isEmpty=false, и старый гвард
  // по isEmpty терял сохранённый текст, а следующий автосейв затирал главу одним
  // символом. Теперь ждём contentReady и засеиваем value независимо от isEmpty.
  // После посева редактор — источник правды: отстающий echo value (в редакторе
  // value обновляется только после записи) уже не применяется и не сбивает ввод.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !contentReady || seededRef.current) return;
    seededRef.current = true;
    const clean = stripSoftHyphensFromHtml(value || '');
    if (clean !== editor.getHTML()) {
      // Посев — не правка автора: из истории отмены исключён, иначе Ctrl+Z стирает загруженный текст.
      editor.chain().setMeta('addToHistory', false).setContent(clean, { emitUpdate: false }).run();
    }
    const loose = loosenSpaces(editor.state.tr);
    if (loose.docChanged) editor.view.dispatch(loose.setMeta('addToHistory', false).setMeta('preventUpdate', true));
    if (highlightCharacters !== false) {
      const decos = findCharacterDecorations(editor.state.doc, charsRef.current);
      editor.view.dispatch(editor.state.tr.setMeta(CHARACTER_HIGHLIGHT_KEY, decos));
    }
    restorePlace(editor);
    onSeedRef.current?.();
    setSeededEditor(editor);
  }, [editor, value, contentReady, highlightCharacters, restorePlace]);

  useSearchJump(editor, seededEditor, contentKey);

  // Текст переписали не здесь, а здесь ничего не набрано: берём его, не пересоздавая редактор.
  useEffect(() => {
    if (!editor || !contentReady || !onExternalText) return;
    return onExternalText((id, html) => {
      if (id !== contentKey || editor.isDestroyed || !seededRef.current) return false;
      replaceKeepingCursor(editor, stripSoftHyphensFromHtml(html));
      return true;
    });
  }, [editor, contentReady, contentKey, onExternalText]);

  // При асинхронной загрузке или обновлении списка персонажей — синхронно обновляем
  // декорации подсветки и пересчитываем исключения для мягких переносов,
  // чтобы имена не разбивались на слоги точками при появлении персонажей после холодного старта.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !contentReady || !seededRef.current) return;
    const charList = characters ?? [];
    const charDecos = highlightCharacters !== false
      ? findCharacterDecorations(editor.state.doc, charList)
      : DecorationSet.empty;
    const exclusions = collectExclusions(editor.state.doc, editor.state, {
      getCharacters: () => charList,
      getLocations: () => places,
      getArticles: () => articles,
    });
    const hyphDecos = buildHyphenationDecos(editor.state.doc, exclusions);

    editor.view.dispatch(
      editor.state.tr
        .setMeta(CHARACTER_HIGHLIGHT_KEY, charDecos)
        .setMeta(HYPH_KEY, hyphDecos),
    );
  }, [editor, contentReady, characters, places, articles, highlightCharacters]);

  const bubbleStateRef = useRef<'hidden' | 'visible' | 'leaving'>('hidden');
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [bubbleState, setBubbleState] = useState<'hidden' | 'visible' | 'leaving'>('hidden');
  const addArticle = useContext(AddArticleContext);
  const [articleTitle, setArticleTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!editor) return;
    const check = () => {
      // Выделенной картинке форматирование не нужно: панель только закрыла бы строку над ней.
      const { selection } = editor.state;
      const hasSelection = !selection.empty && !(selection instanceof NodeSelection);
      if (hasSelection) setArticleTitle(articleTitleFromSelection(editor.state.doc, selection.from, selection.to));
      const cur = bubbleStateRef.current;
      if (hasSelection && cur !== 'visible') {
        if (bubbleTimerRef.current) { clearTimeout(bubbleTimerRef.current); bubbleTimerRef.current = null; }
        bubbleStateRef.current = 'visible';
        setBubbleState('visible');
      } else if (!hasSelection && cur === 'visible') {
        bubbleStateRef.current = 'leaving';
        setBubbleState('leaving');
        bubbleTimerRef.current = setTimeout(() => {
          bubbleStateRef.current = 'hidden';
          setBubbleState('hidden');
        }, 80);
      }
    };
    editor.on('selectionUpdate', check);
    editor.on('blur', check);
    return () => {
      editor.off('selectionUpdate', check);
      editor.off('blur', check);
      if (bubbleTimerRef.current) { clearTimeout(bubbleTimerRef.current); bubbleTimerRef.current = null; }
    };
  }, [editor]);

  const [spellPopup, setSpellPopup] = useState<{
    x: number; y: number; wordTop: number; suggestions: string[]; from: number; to: number; word: string;
  } | null>(null);
  const spellPopupRef = useRef<HTMLDivElement>(null);

  // Окошко не должно выходить за край экрана: на телефоне подпись Спеллера шире слова.
  useLayoutEffect(() => {
    const popup = spellPopupRef.current;
    if (!spellPopup || !popup) return;
    const { width, height } = popup.getBoundingClientRect();
    const maxLeft = window.innerWidth - width - 8;
    popup.style.left = `${Math.max(8, Math.min(spellPopup.x, maxLeft))}px`;
    const fitsBelow = spellPopup.y + height <= window.innerHeight - 8;
    popup.style.top = `${fitsBelow ? spellPopup.y : Math.max(8, spellPopup.wordTop - height - 6)}px`;
  }, [spellPopup]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let dom: HTMLElement;
    try { dom = editor.view.dom as HTMLElement; } catch { return; }
    const handleClick = (evt: Event) => {
      const e = evt as MouseEvent;
      const span = (e.target as HTMLElement).closest('.lt-spell') as HTMLElement | null;
      if (!span) { setSpellPopup(null); return; }
      const suggestions = (span.dataset.lt ?? '').split('|').filter(Boolean);
      const word = span.dataset.word ?? '';
      if (!suggestions.length && !word) { setSpellPopup(null); return; }
      const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!coords) return;
      const decoState = LT_KEY.getState(editor.view.state);
      if (!decoState) return;
      const found = decoState.find(coords.pos, coords.pos + 1);
      if (!found.length) return;
      const rect = span.getBoundingClientRect();
      setSpellPopup({ x: rect.left, y: rect.bottom + 6, wordTop: rect.top, suggestions, from: found[0].from, to: found[0].to, word });
    };
    dom.addEventListener('click', handleClick);
    return () => dom.removeEventListener('click', handleClick);
  }, [editor]);

  useEffect(() => {
    if (!spellPopup) return;
    const dismiss = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.spell-popup')) setSpellPopup(null);
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, [spellPopup]);

  // Escape сначала закрывает подсказку орфографии и только потом выходит из «Фокуса» (B-55).
  useEscapeToClose(spellPopup !== null, () => setSpellPopup(null));

  const applySuggestion = useCallback((suggestion: string) => {
    if (!spellPopup || !editor) return;
    const { from, to } = spellPopup;
    editor.chain().focus().command(({ tr, state }) => {
      tr.replaceWith(from, to, state.schema.text(suggestion));
      // Маппируем существующие декорации через изменения транзакции
      // и удаляем только декорацию исправленного слова —
      // остальные подчёркивания остаются на месте без мерцания.
      const old = LT_KEY.getState(state);
      if (old) {
        const mapped = old.map(tr.mapping, tr.doc);
        const mFrom = tr.mapping.map(from, -1);
        const mTo   = tr.mapping.map(to,   1);
        const toRemove = mapped.find(mFrom, mTo);
        tr.setMeta(LT_KEY, toRemove.length ? mapped.remove(toRemove) : mapped);
      }
      return true;
    }).run();
    setSpellPopup(null);
  }, [spellPopup, editor]);

  const addToDictionary = useCallback(() => {
    if (!spellPopup || !editor) return;
    const { from, to, word } = spellPopup;
    editor.chain().focus().command(({ tr, state }) => {
      const old = LT_KEY.getState(state);
      if (old) {
        const toRemove = old.find(from, to);
        if (toRemove.length) tr.setMeta(LT_KEY, old.remove(toRemove));
      }
      return true;
    }).run();
    onAddWord?.(word);
    setSpellPopup(null);
  }, [spellPopup, editor, onAddWord]);

  const applyColor = useCallback((value: string) => {
    if (!editor) return;
    if (value === '') {
      editor.chain().focus().unsetColor().run();
    } else {
      editor.chain().focus().setColor(value).run();
    }
  }, [editor]);

  const activeColor = editor
    ? (editor.getAttributes('textStyle').color as string | undefined) ?? null
    : null;

  const runFmt = useCallback((name: string) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    if (name === 'bold')      chain.toggleBold().run();
    else if (name === 'italic')    chain.toggleItalic().run();
    else if (name === 'underline') chain.toggleUnderline().run();
    else if (name === 'strike')    chain.toggleStrike().run();
  }, [editor]);

  return (
    <>
      {editor && bubbleState !== 'hidden' && (
        <BubbleMenu editor={editor} shouldShow={() => true}>
          <div className={`bubble-menu${bubbleState === 'leaving' ? ' bubble-menu--leaving' : ''}`}>
            <div className="bubble-fmt">
              {FMT.map(({ name, icon, label }) => (
                <button
                  key={name}
                  title={label}
                  aria-label={label}
                  className={'bubble-btn' + (editor.isActive(name) ? ' bubble-btn--on' : '')}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => { runFmt(name); }}
                >
                  <Icon name={icon} size={14} />
                </button>
              ))}
              <button
                title="Очистить форматирование"
                aria-label="Очистить форматирование"
                className="bubble-btn"
                onMouseDown={e => e.preventDefault()}
                  onClick={() => { editor.chain().focus().unsetAllMarks().clearNodes().run(); }}
              >
                <Icon name="clear" size={14} />
              </button>
            </div>
            <div className="bubble-sep" />
            <div className="bubble-colors">
              {TEXT_COLORS.map(({ label, value, bg }) => {
                const isOn = value === '' ? activeColor === null : activeColor === value;
                return (
                  <button
                    key={label}
                    title={label}
                    aria-label={label}
                    className={'bubble-color' + (isOn ? ' bubble-color--on' : '') + (bg === null ? ' bubble-color--clear' : '')}
                    style={bg ? { background: bg } : undefined}
                    onMouseDown={e => e.preventDefault()}
                  onClick={() => { applyColor(value); }}
                  >
                    {bg === null && <span style={{ fontSize: 'var(--fs-label)', color: 'oklch(0.72 0.012 70)', lineHeight: 1 }}>×</span>}
                  </button>
                );
              })}
            </div>
            {addArticle && articleTitle && (
              <>
                <div className="bubble-sep" />
                <button
                  type="button"
                  className="bubble-btn bubble-article"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => {
                    const { from, to } = editor.state.selection;
                    const start = editor.view.coordsAtPos(from);
                    addArticle(articleTitle, { left: start.left, top: start.top, bottom: editor.view.coordsAtPos(to).bottom });
                  }}
                >
                  <Icon name="encyclopedia" size={14} />
                  В энциклопедию
                </button>
              </>
            )}
          </div>
        </BubbleMenu>
      )}
      {/* До прихода контента пустой редактор выглядел бы как пустая глава
          («Начните писать…», «Знаков: 0») — показываем заглушку строк. */}
      {!contentReady && (
        <div className={className} style={style}>
          <Skeleton tone={loadingTone} lines={9} height={14} gap={18} widths={[96, 100, 100, 58, 96, 100, 100, 100, 42]} />
        </div>
      )}
      {contentReady && <SpellcheckOffer />}
      <EditorContent editor={editor} className={className} style={contentReady ? style : { ...style, display: 'none' }} />
      {editor && contentReady && <ImageAltField editor={editor} />}
      {spellPopup && createPortal(
        <div
          ref={spellPopupRef}
          className="spell-popup ym-hide-content"
          style={{ left: spellPopup.x, top: spellPopup.y }}
        >
          {spellPopup.suggestions.map(s => (
            <button
              key={s}
              className="spell-popup__item"
              onMouseDown={e => { e.preventDefault(); applySuggestion(s); }}
            >
              {s}
            </button>
          ))}
          {spellPopup.word && (
            <>
              {spellPopup.suggestions.length > 0 && <div className="spell-popup__sep" />}
              <button
                className="spell-popup__item spell-popup__item--muted"
                onMouseDown={e => { e.preventDefault(); addToDictionary(); }}
              >
                Добавить в словарь
              </button>
            </>
          )}
          <div className="spell-popup__sep" />
          <SpellerCredit className="spell-popup__item" />
        </div>,
        document.body
      )}
    </>
  );
}
