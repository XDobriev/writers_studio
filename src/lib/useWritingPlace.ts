import { createContext, useCallback, useContext, useEffect } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { watchOfflineWipe } from './offlineStore';
import { REPLACED_IN_BOOK } from './replaceKeepingCursor';
import { editorKeyOf, SearchJumpContext } from './searchJump';
import { capturePlace, findPlace, placeFor, rememberCursor, rememberTyping } from './writingPlace';

/** Набор не ждёт записи на устройство: место пишется, когда автор остановился или уходит. */
const PAUSE_MS = 1000;

/** Одно открытие книги: место возвращается только в той главе, с которой её открыли. */
export interface WritingSession {
  bookId: string;
  /** Слова в главах книги сейчас: по ним видно, где потом писали с другого устройства. */
  words: () => Record<string, number>;
  /** Глава, с которой открыли книгу, пока автор не перешёл в другую. */
  opened: string | null;
  moved: boolean;
}

export const createWritingSession = (bookId: string, words: () => Record<string, number>): WritingSession =>
  ({ bookId, words, opened: null, moved: false });

/** Без сессии (демо, поля вне рукописи) место не запоминается. */
export const WritingPlaceContext = createContext<WritingSession | null>(null);

const placed = new WeakSet<Editor>();
/** Курсор в этом редакторе уже стоит там, где автор остановился. */
export const isCursorPlaced = (editor: Editor): boolean => placed.has(editor);

/** Чей текст в редакторе: при смене главы свойства компонента обгоняют сам редактор. */
function keyOf(editor: Editor): string {
  const attributes = editor.options.editorProps.attributes;
  return (typeof attributes === 'object' && attributes['data-content-key']) || '';
}

/** Прокручивает лист так, чтобы строка с курсором была чуть выше середины. Фокус не трогает: на телефоне он открыл бы клавиатуру. */
function showLine(view: EditorView, pos: number): void {
  const sheet = view.dom.closest('.sheet-wrap');
  if (!sheet) return;
  sheet.scrollTop += view.coordsAtPos(pos).top - sheet.getBoundingClientRect().top - sheet.clientHeight * 0.4;
}

/**
 * Запоминает, где автор остановился (F-32), и возвращает `restore` — вызвать сразу после посева текста,
 * до `onSeed`: вставленная сцена и переход из поиска прокручивают позже и остаются в силе.
 */
export function useWritingPlace(editor: Editor | null, seeded: Editor | null): (editor: Editor) => void {
  const session = useContext(WritingPlaceContext);
  const jump = useContext(SearchJumpContext)?.jump;
  const jumpKey = jump ? editorKeyOf(jump) : null;

  useEffect(() => {
    if (!session || !editor || editor.isDestroyed || seeded !== editor) return;
    const key = keyOf(editor);
    const wiped = watchOfflineWipe();
    let seen: { doc: Node; pos: number } | null = null;
    let typed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      clearTimeout(timer);
      // После выхода из аккаунта слов рукописи на устройстве быть не должно.
      if (!seen || wiped()) return;
      const place = capturePlace(seen.doc, seen.pos);
      seen = null;
      if (!place) return;
      if (typed && !key.startsWith('draft-')) rememberTyping(session.bookId, key, place, session.words());
      else rememberCursor(session.bookId, key, place);
      typed = false;
    };
    const note = () => {
      seen = { doc: editor.state.doc, pos: editor.state.selection.head };
      clearTimeout(timer);
      timer = setTimeout(flush, PAUSE_MS);
    };
    const onUpdate = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged && !transaction.getMeta(REPLACED_IN_BOOK)) typed = true;
      note();
    };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };

    editor.on('selectionUpdate', note);
    editor.on('update', onUpdate);
    // Ушли по ссылке сразу после набора: обзор книги читает место раньше, чем редактор закроется.
    editor.on('blur', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      editor.off('selectionUpdate', note);
      editor.off('update', onUpdate);
      editor.off('blur', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
      flush();
    };
  }, [session, editor, seeded]);

  return useCallback((target: Editor) => {
    if (!session) return;
    const key = keyOf(target);
    session.opened ??= key;
    // Открыли из поиска: автор пришёл к найденному, а не к прежнему месту, и курсор в текст не ставится.
    if (session.opened !== key || jumpKey === key) session.moved = true;
    if (session.moved) return;
    const place = placeFor(session.bookId, key);
    const pos = place && findPlace(target.state.doc, place);
    if (pos === null) return;
    const { tr } = target.state;
    target.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos)).setMeta('addToHistory', false));
    // Текст в том же редакторе могли взять заново: тогда лист уже перед глазами автора, и прокрутка сбила бы чтение.
    if (!placed.has(target)) showLine(target.view, pos);
    placed.add(target);
  }, [session, jumpKey]);
}
