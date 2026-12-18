import { useContext, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { showSearchHit } from '../extensions/SearchHighlight';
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
}
