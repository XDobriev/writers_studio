import { createDocument, type Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import type { Node } from '@tiptap/pm/model';
import { loosenSpaces } from './keepSpaces';

/** Та же позиция в абзаце, который не изменился; null — такого абзаца в новом тексте нет. */
function samePlace(before: Node, after: Node, pos: number): number | null {
  const $pos = before.resolve(pos);
  if ($pos.depth === 0) return null;
  const block = $pos.node(1);
  const index = $pos.index(0);
  let found: number | null = null;
  let distance = Infinity;
  after.forEach((child, offset, i) => {
    if (Math.abs(i - index) < distance && child.eq(block)) {
      found = offset + (pos - $pos.before(1));
      distance = Math.abs(i - index);
    }
  });
  return found;
}

/**
 * Подставляет в редактор чужой текст, меняя только отличающийся кусок: курсор остаётся на своём
 * месте, Ctrl+Z отменяет лишь набранное здесь, а `onUpdate` не срабатывает — это не правка автора.
 */
export function replaceKeepingCursor(editor: Editor, html: string): void {
  const next = loosenSpaces(new Transform(createDocument(html, editor.schema, editor.options.parseOptions))).doc;
  const { doc } = editor.state;
  const start = doc.content.findDiffStart(next.content);
  if (start === null) return;
  let { a: endOld, b: endNew } = doc.content.findDiffEnd(next.content)!;
  // Повторяющийся текст: совпадения с начала и с конца нахлёстываются.
  const overlap = start - Math.min(endOld, endNew);
  if (overlap > 0) { endOld += overlap; endNew += overlap; }
  let tr = editor.state.tr.replace(start, endOld, next.slice(start, endNew));
  // Кусок лёг не так (разная вложенность блоков) — заменяем документ целиком.
  if (!tr.doc.eq(next)) tr = editor.state.tr.replaceWith(0, doc.content.size, next.content);
  // Правки выше и ниже курсора дают один большой кусок вокруг него: ищем абзац автора заново.
  const anchor = samePlace(doc, tr.doc, editor.state.selection.anchor);
  const head = samePlace(doc, tr.doc, editor.state.selection.head);
  if (anchor !== null && head !== null) tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true));
}
