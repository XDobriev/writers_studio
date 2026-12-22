// Вставка простого текста: ProseMirror выбрасывает все пустые строки, а авторы отделяют ими сцены (D-25).

import { Fragment, Slice, type ResolvedPos } from '@tiptap/pm/model';

/**
 * Абзацы вставляемого текста, где пустой абзац — смена сцены. `null` — оставить обычную вставку:
 * пустых строк нет или они стоят между всеми абзацами, то есть это оформление источника.
 */
function sceneBlocks(text: string): string[] | null {
  const blocks: string[] = [];
  let paragraphs = 0;
  let breaks = 0;
  let blank = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) {
      blank = true;
      continue;
    }
    if (blank && paragraphs) {
      blocks.push('');
      breaks++;
    }
    blocks.push(line);
    paragraphs++;
    blank = false;
  }
  if (!breaks || breaks === paragraphs - 1) return null;
  // Перевод строки в начале и в конце значит то же, что и при обычной вставке.
  if (/^[\r\n]/.test(text)) blocks.unshift('');
  if (/[\r\n]$/.test(text)) blocks.push('');
  return blocks;
}

/** `clipboardTextParser` редактора: на `null` ProseMirror разбирает текст сам. */
export function parseSceneText(text: string, $context: ResolvedPos): Slice {
  const blocks = sceneBlocks(text);
  if (!blocks) return null as unknown as Slice;
  const { schema } = $context.doc.type;
  const marks = $context.marks();
  const nodes = blocks.map((block) => schema.nodes.paragraph.create(null, block ? schema.text(block, marks) : null));
  // Крайние абзацы открыты: они сливаются с тем, что стоит вокруг курсора.
  return new Slice(Fragment.from(nodes), 1, 1);
}
