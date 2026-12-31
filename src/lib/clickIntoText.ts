import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

const isFirefox = () => typeof navigator !== 'undefined' && /Firefox\/\d/.test(navigator.userAgent);

/**
 * Firefox отдаёт редактору фокус раньше, чем ставит курсор по щелчку. Редактор на фокус перерисовывается и
 * возвращает прежнее выделение, поэтому первый щелчок в текст ставил курсор на старое место (до F-32 — в конец главы).
 * Ставим курсор под мышь до фокуса; дальше щелчок и выделение мышью идут как обычно.
 */
export function clickIntoText(view: EditorView, event: MouseEvent): boolean {
  if (!isFirefox() || view.hasFocus() || event.button !== 0 || event.shiftKey) return false;
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (at) {
    const { tr } = view.state;
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at.pos))).setMeta('addToHistory', false));
  }
  return false;
}
