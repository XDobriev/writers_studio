// @vitest-environment jsdom
// Отступ пробелами и двойные пробелы переживают повторное открытие главы (B-59): разбор HTML
// схлопывает обычные пробелы, поэтому повторные уходят в сохранение неразрывными.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: Root[] = [];
afterEach(() => { act(() => roots.forEach((r) => r.unmount())); roots = []; });

async function open(value: string, contentKey = 'c1') {
  let editor: Editor | null = null;
  const onChange = vi.fn();
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  await act(async () => {
    root.render(
      <RichEditor value={value} onChange={onChange} contentKey={contentKey} contentReady
        onEditor={(e) => { if (e) editor = e; }} />,
    );
  });
  await vi.waitFor(() => expect(editor).not.toBeNull());
  const e = () => editor!;
  /** Набор текста в конец первого абзаца — как это делает клавиатура: без разбора HTML. */
  const type = async (text: string, at?: number) => {
    await act(async () => { e().view.dispatch(e().state.tr.insertText(text, at ?? e().state.doc.firstChild!.nodeSize - 1)); });
  };
  const saved = () => onChange.mock.lastCall![0] as string;
  return { editor: e, type, saved };
}

/** Что увидит автор: неразрывный пробел на экране не отличить от обычного. */
const seen = (editor: Editor) => editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n', '\n').replace(/\u00A0/g, ' ').replace(/\u00AD/g, '');

async function reopened(html: string) {
  return (await open(html, 'c2')).editor();
}

describe('RichEditor: повторные пробелы после повторного открытия', () => {
  it.each([
    ['отступ в начале абзаца', '    Отступ'],
    ['двойной пробел после точки', 'Раз.  Два'],
    ['три пробела между словами', 'раз   два'],
  ])('%s', async (_name, text) => {
    const page = await open('<p></p>');
    await page.type(text);

    expect(seen(await reopened(page.saved()))).toBe(text);
  });

  it('пробелы по разные стороны жирного слова', async () => {
    const page = await open('<p>раз <strong>два</strong></p>');
    await page.type(' ', 5);

    expect(seen(await reopened(page.saved()))).toBe('раз  два');
  });

  it('отступ после переноса строки (Shift+Enter)', async () => {
    const page = await open('<p>Строка<br>вторая</p>');
    await page.type('   ', 8);

    expect(seen(await reopened(page.saved()))).toBe('Строка\n   вторая');
  });

  it('после повторного открытия правка сохраняет прежние пробелы', async () => {
    const page = await open('<p></p>');
    await page.type('   Раз.  Два');

    const again = await open(page.saved(), 'c2');
    await again.type('!');

    expect(again.saved()).toBe(page.saved().replace('</p>', '!</p>'));
  });

  // Иначе оставшийся от пары неразрывный пробел навсегда склеивал два слова: на экране его не отличить.
  it('удалили один из двух пробелов после повторного открытия — остаётся обычный', async () => {
    const page = await open('<p></p>');
    await page.type('Раз.  Два');

    const again = await open(page.saved(), 'c2');
    const beforeWord = 1 + 'Раз.  '.length;
    await act(async () => { again.editor().view.dispatch(again.editor().state.tr.delete(beforeWord - 1, beforeWord)); });

    expect(again.saved()).toBe('<p>Раз. Два</p>');
  });

  it('одиночный неразрывный пробел из вставленного текста не трогает', async () => {
    const page = await open('<p>ст.&nbsp;26</p>');
    await page.type('!');

    expect(page.saved()).toBe('<p>ст.&nbsp;26!</p>');
  });

  it('одиночные пробелы и пробел в конце абзаца остаются обычными', async () => {
    const page = await open('<p></p>');
    await page.type('Раз два ');

    expect(page.saved()).toBe('<p>Раз два </p>');
  });

  it('в блоке кода пробелы не трогает', async () => {
    const page = await open('<pre><code>a</code></pre>');
    await page.type('    b', 1);

    expect(page.saved()).toContain('    ba');
    expect(page.saved()).not.toContain('&nbsp;');
  });

  it('импортированная вёрстка с переносами не получает лишних пробелов', async () => {
    const page = await open('<p>\n    Абзац  с вёрсткой\n  </p>\n  <p>Второй</p>');
    await page.type('!');

    expect(page.saved()).toBe('<p>Абзац с вёрсткой!</p><p>Второй</p>');
  });
});
