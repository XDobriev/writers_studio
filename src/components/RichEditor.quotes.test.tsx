// @vitest-environment jsdom
// Набранная прямая кавычка превращается в «ёлочку», внутри ёлочек — в „лапки“.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: Root[] = [];
afterEach(() => { act(() => roots.forEach((r) => r.unmount())); roots = []; });

async function open(value = '<p></p>') {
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
  const e = () => editor!;
  /** Набор по знаку через правила ввода — как с клавиатуры. */
  const type = async (text: string) => {
    for (const char of text) {
      await act(async () => {
        const { view } = e();
        const { from, to } = view.state.selection;
        const handled = view.someProp('handleTextInput', (f) => f(view, from, to, char, () => view.state.tr.insertText(char, from, to)));
        if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
      });
    }
  };
  const run = async (command: (ed: Editor) => void) => { await act(async () => { command(e()); }); };
  const seen = () => e().state.doc.textBetween(0, e().state.doc.content.size, '\n', '\n');
  return { type, run, seen };
}

describe('RichEditor: кавычки-ёлочки', () => {
  it.each([
    ['пара кавычек', '"Привет"', '«Привет»'],
    ['вложенные — лапки', '"Роман "Идиот""', '«Роман „Идиот“»'],
    ['после тире и скобки', '— "Да" ("нет")', '— «Да» («нет»)'],
    ['две цитаты подряд', '"раз" и "два"', '«раз» и «два»'],
    ['знаки перед закрывающей', '"Кто?" — "Я…"', '«Кто?» — «Я…»'],
    ['оборванная реплика', '"Да я—" начал он', '«Да я—» начал он'],
    ['оборванная вложенная цитата', '"Он сказал "да я—" и ушёл"', '«Он сказал „да я—“ и ушёл»'],
    ['тире вплотную к слову без открытой кавычки', 'слово—"да"', 'слово—«да»'],
    ['тире в начале цитаты', '"—"Да""', '«—„Да“»'],
  ])('%s', async (_name, input, expected) => {
    const page = await open();
    await page.type(input);

    expect(page.seen()).toBe(expected);
  });

  it('после переноса строки (Shift+Enter) кавычка открывающая', async () => {
    const page = await open();
    await page.type('Строка');
    await page.run((ed) => { ed.commands.setHardBreak(); });
    await page.type('"Да"');

    expect(page.seen()).toBe('Строка\n«Да»');
  });

  it('Backspace сразу после замены возвращает прямую кавычку', async () => {
    const page = await open();
    await page.type('5"');
    await page.run((ed) => { ed.commands.keyboardShortcut('Backspace'); });

    expect(page.seen()).toBe('5"');
  });

  it('в блоке кода кавычка остаётся прямой', async () => {
    const page = await open('<pre><code></code></pre>');
    await page.run((ed) => { ed.commands.setTextSelection(1); });
    await page.type('"a"');

    expect(page.seen()).toContain('"a"');
  });

  it('уже написанные прямые кавычки не переписывает', async () => {
    const page = await open('<p>"старое"</p>');
    await page.run((ed) => { ed.commands.focus('end'); });
    await page.type(' "новое"');

    expect(page.seen()).toBe('"старое" «новое»');
  });
});
