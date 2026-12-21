import { useContext, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { showSearchHit } from '../extensions/SearchHighlight';
import { registerOpenEditorReplace } from './bookSearchStore';
import { replaceKeepingCursor, sameText } from './replaceKeepingCursor';
import { editorKeyOf, SearchJumpContext } from './searchJump';

/** Выполняет переход из поиска, когда редактор этой главы получил свой текст. */
export function useSearchJump(editor: Editor | null, seeded: Editor | null, contentKey: string): void {
  const context = useContext(SearchJumpContext);
  const jump = context?.jump ?? null;
  const doneRef = useRef(context?.done);
  doneRef.current = context?.done;

  useEffect(() => {
    if (!jump || editorKeyOf(jump) !== contentKey || !editor || seeded !== editor) return;
    // После тика: окно поиска к этому времени вернуло фокус, и он не перебьёт прокрутку.
    const timer = setTimeout(() => {
      if (editor.isDestroyed) return;
      doneRef.current?.(showSearchHit(editor.view, jump));
    }, 0);
    return () => clearTimeout(timer);
  }, [jump, editor, seeded, contentKey]);

  // Замена по книге обновляет открытую главу/сцену прямо в редакторе (с Ctrl+Z и автосейвом).
  useEffect(() => {
    if (!context || !editor || seeded !== editor) return;
    return registerOpenEditorReplace((kind, id, html, foundIn) => {
      if (editorKeyOf({ kind, id }) !== contentKey || editor.isDestroyed) return false;
      // Пока окно поиска было открыто, сюда мог прийти текст из другой вкладки или от соавтора.
      if (!sameText(editor, foundIn)) return 'stale';
      replaceKeepingCursor(editor, html, true);
      return 'applied';
    });
  }, [context, editor, seeded, contentKey]);
}
