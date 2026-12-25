// Вставка простого текста: ProseMirror выбрасывает все пустые строки, а авторы отделяют ими сцены (D-25).

import { Fragment, Slice, type ResolvedPos } from '@tiptap/pm/model';

/**
 * Абзацы вставляемого текста, где пустой абзац — смена сцены. `null` — оставить обычную вставку: сцены ничем не отделены.
 * Пустые строки, которые стоят между всеми абзацами, — оформление источника; тогда сцену отделяет промежуток больше обычного.
 */
function sceneBlocks(text: string): string[] | null {
  const paragraphs: string[] = [];
  /** Сколько пустых строк перед каждым абзацем, кроме первого. */
  const gaps: number[] = [];
  let blank = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) {
      blank++;
      continue;
    }
    if (paragraphs.length) gaps.push(blank);
    paragraphs.push(line);
    blank = 0;
  }
  const usual = gaps.reduce((min, gap) => Math.min(min, gap), Infinity);
  if (!gaps.some((gap) => gap > usual)) return null;
  const blocks = paragraphs.flatMap((line, i) => (i && gaps[i - 1] > usual ? ['', line] : [line]));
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
