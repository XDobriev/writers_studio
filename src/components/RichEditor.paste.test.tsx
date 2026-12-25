// @vitest-environment jsdom
// Вставка простого текста: пустая строка, отделяющая сцены, остаётся в главе (D-25).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: Root[] = [];
afterEach(() => { act(() => roots.forEach((r) => r.unmount())); roots = []; });

/** Абзацы главы после вставки текста в редактор с заданным содержимым. */
async function paste(text: string, value = '<p></p>') {
  let editor: Editor | null = null;
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  await act(async () => {
    root.render(
      <RichEditor value={value} onChange={() => {}} contentKey="c1" contentReady
        onEditor={(e) => { if (e) editor = e; }} />,
    );
  });
  await vi.waitFor(() => expect(editor).not.toBeNull());
  await act(async () => {
    editor!.commands.focus('end');
    // В jsdom нет ClipboardEvent, а без события pasteText создаёт его сам.
    editor!.view.pasteText(text, new Event('paste') as ClipboardEvent);
  });
  const paragraphs: string[] = [];
  editor!.state.doc.forEach((node) => paragraphs.push(node.textContent));
  return paragraphs;
}

describe('RichEditor: пустые строки при вставке', () => {
  it('пустая строка между сценами остаётся пустым абзацем', async () => {
    expect(await paste('Раз.\nДва.\n\nТри.')).toEqual(['Раз.', 'Два.', '', 'Три.']);
  });

  it('несколько пустых строк подряд и строка из пробелов — один пустой абзац', async () => {
    expect(await paste('Раз.\r\nДва.\r\n\r\n  \r\n\r\nТри.')).toEqual(['Раз.', 'Два.', '', 'Три.']);
  });

  it('пустая строка между всеми абзацами — оформление источника, в главу не идёт', async () => {
    expect(await paste('Раз.\n\nДва.\n\nТри.')).toEqual(['Раз.', 'Два.', 'Три.']);
  });

  it('промежуток больше обычного отделяет сцену и там, где пустая строка стоит везде', async () => {
    expect(await paste('Раз.\n\nДва.\n\n\n\nТри.\n\nЧетыре.')).toEqual(['Раз.', 'Два.', '', 'Три.', 'Четыре.']);
  });

  it('текст без пустых строк вставляется как раньше', async () => {
    expect(await paste('Раз.\nДва.\n')).toEqual(['Раз.', 'Два.', '']);
  });

  it('первый абзац продолжает строку, в которую вставляют, а перевод строки в конце сохраняется', async () => {
    expect(await paste(' Раз.\nДва.\n\nТри.\n', '<p>Было.</p>')).toEqual(['Было. Раз.', 'Два.', '', 'Три.', '']);
  });
});
