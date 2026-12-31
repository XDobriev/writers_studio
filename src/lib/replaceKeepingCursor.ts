import { createDocument, type Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import type { Node } from '@tiptap/pm/model';
import { keepSpaces, loosenSpaces } from './keepSpaces';
import { stripSoftHyphensFromHtml } from './softHyphens';

/** Метка правки, которую сделала замена по книге, а не автор набором. */
export const REPLACED_IN_BOOK = 'replacedInBook';

/** Документ, каким этот HTML открыл бы редактор. */
function docFromHtml(editor: Editor, html: string): Node {
  return loosenSpaces(new Transform(createDocument(html, editor.schema, editor.options.parseOptions))).doc;
}

/** Пустой абзац в конце редактор добавляет сам: разницей текста он не считается. */
function withoutTail(doc: Node) {
  const blocks: Node[] = [];
  doc.forEach((block) => blocks.push(block));
  while (blocks.length && blocks[blocks.length - 1].type.name === 'paragraph' && blocks[blocks.length - 1].content.size === 0) blocks.pop();
  return blocks;
}

export function sameText(editor: Editor, html: string): boolean {
  // Обе стороны разбираются из HTML одинаково. В живом документе есть то, чего разбор не хранит
  // (пробел на краю абзаца, цвет в виде #rrggbb): напрямую свой же текст выглядел бы чужим.
  const saved = keepSpaces(stripSoftHyphensFromHtml(editor.getHTML()));
  const mine = withoutTail(docFromHtml(editor, saved));
  const other = withoutTail(docFromHtml(editor, stripSoftHyphensFromHtml(html)));
  return mine.length === other.length && mine.every((block, i) => block.eq(other[i]));
}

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
 * Подставляет в редактор текст, меняя только отличающийся кусок: курсор остаётся на своём месте.
 * По умолчанию — чужой текст (`asEdit = false`): Ctrl+Z не трогает, `onUpdate` не срабатывает.
 * При `asEdit = true` (замена по книге) попадает в историю отмены и уходит в автосохранение.
 */
export function replaceKeepingCursor(editor: Editor, html: string, asEdit = false): void {
  const next = docFromHtml(editor, html);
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
  editor.view.dispatch(asEdit ? tr.setMeta(REPLACED_IN_BOOK, true) : tr.setMeta('addToHistory', false).setMeta('preventUpdate', true));
}
