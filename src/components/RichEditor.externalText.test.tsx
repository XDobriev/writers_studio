// @vitest-environment jsdom
// Главу переписали в другой вкладке: редактор берёт новый текст, не сдвигая курсор, не считая
// это своей правкой и не давая отменить чужой абзац через Ctrl+Z (B-49).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';
import type { ExternalTextListener, ExternalTextSource } from '../lib/chapterSignal';
import { applyOpenEditorReplace } from '../lib/bookSearchStore';
import { SearchJumpContext } from '../lib/searchJump';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

async function open(value: string) {
  const listeners = new Set<ExternalTextListener>();
  const source: ExternalTextSource = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  let editor: Editor | null = null;
  const onChange = vi.fn();
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(
      <RichEditor value={value} onChange={onChange} contentKey="c1" contentReady onExternalText={source}
        onEditor={(e) => { if (e) editor = e; }} />,
    );
  });
  await vi.waitFor(() => expect(listeners.size).toBe(1));
  const send = async (id: string, html: string) => {
    let taken: boolean[] = [];
    await act(async () => { taken = [...listeners].map((l) => l(id, html)); });
    return taken.some(Boolean);
  };
  const text = () => editor!.getText({ blockSeparator: '\n' }).replace(/­/g, '');
  return { editor: () => editor!, onChange, send, text };
}

describe('RichEditor: текст из другой вкладки', () => {
  it('дописанный абзац появляется, курсор остаётся у того же слова, onChange молчит', async () => {
    const page = await open('<p>Первый абзац</p><p>Второй абзац</p>');
    // Курсор после слова «Второй».
    await act(async () => { page.editor().commands.setTextSelection(1 + 'Первый абзац'.length + 2 + 'Второй'.length); });
    const before = () => page.editor().state.doc.textBetween(0, page.editor().state.selection.from, '\n').replace(/­/g, '');
    expect(before()).toBe('Первый абзац\nВторой');

    expect(await page.send('c1', '<p>Первый абзац, поправленный</p><p>Второй абзац</p><p>Третий</p>')).toBe(true);

    expect(page.text()).toBe('Первый абзац, поправленный\nВторой абзац\nТретий');
    expect(before()).toBe('Первый абзац, поправленный\nВторой');
    expect(page.onChange).not.toHaveBeenCalled();
  });

  it('повторные пробелы чужого текста в редакторе обычные, как при наборе (B-59)', async () => {
    const page = await open('<p>Раз</p>');

    await page.send('c1', '<p>Раз.&nbsp; Два</p>');

    expect(page.editor().state.doc.textContent.replace(/\u00ad/g, '')).toBe('Раз.  Два');
    expect(page.onChange).not.toHaveBeenCalled();
  });

  it('отмена убирает только набранное здесь, чужой текст остаётся', async () => {
    const page = await open('<p>Текст</p>');
    await act(async () => { page.editor().commands.insertContentAt(1, 'Мой '); });
    await page.send('c1', '<p>Мой Текст и чужой</p>');

    await act(async () => { page.editor().commands.undo(); });

    expect(page.text()).toBe('Текст и чужой');
  });

  it.each([
    ['<p>а</p><p>а</p>', '<p>а</p><p>а</p><p>а</p>'],
    ['<p>абв</p>', '<h2>абв</h2><p>где</p>'],
    ['<p><strong>жирный</strong> и нет</p>', '<p>жирный и нет</p>'],
    ['<p>одна</p><ul><li><p>пункт</p></li></ul>', '<p>одна пункт</p>'],
    ['<p>было много</p><p>абзацев</p>', '<p></p>'],
  ])('%s → %s: документ в точности новый', async (from, to) => {
    const page = await open(from);
    // При открытии редактор сам дописывает пустой абзац после списка.
    page.onChange.mockClear();
    await page.send('c1', to);
    expect(page.editor().getHTML().replace(/­/g, '')).toBe(to);
    expect(page.onChange).not.toHaveBeenCalled();
  });

  it('чужая глава не принимается', async () => {
    const page = await open('<p>Текст</p>');
    expect(await page.send('c2', '<p>Другая глава</p>')).toBe(false);
    expect(page.text()).toBe('Текст');
  });

  it('F-16: замена по книге в открытом редакторе вызывает onChange и откатывается через Ctrl+Z', async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    root = createRoot(document.createElement('div'));
    await act(async () => {
      root!.render(
        <SearchJumpContext.Provider value={{ jump: null, done: () => {} }}>
          <RichEditor value="<p>Иней ждала у башни.</p><p>Второй абзац</p>" onChange={onChange} contentKey="c1" contentReady
            onEditor={(e) => { if (e) editor = e; }} />
        </SearchJumpContext.Provider>,
      );
    });
    await vi.waitFor(() => expect(editor).not.toBeNull());
    onChange.mockClear();

    let handled: string | false = false;
    await act(async () => {
      handled = applyOpenEditorReplace('chapter', 'c1', '<p>Рута ждала у башни.</p><p>Второй абзац</p>', '<p>Иней ждала у башни.</p><p>Второй абзац</p>');
    });
    expect(handled).toBe('applied');
    expect(editor!.getText({ blockSeparator: '\n' }).replace(/\u00ad/g, '')).toBe('Рута ждала у башни.\nВторой абзац');
    expect(onChange).toHaveBeenCalledWith('<p>Рута ждала у башни.</p><p>Второй абзац</p>');

    // Ctrl+Z откатывает замену к исходному тексту главы.
    await act(async () => { editor!.commands.undo(); });
    expect(editor!.getText({ blockSeparator: '\n' }).replace(/\u00ad/g, '')).toBe('Иней ждала у башни.\nВторой абзац');
  });

  it.each([
    ['отступ и двойные пробелы', '<p>\u00a0\u00a0Иней  ждала.</p>'],
    ['мягкие переносы в сохранённом тексте', '<p>Иней жда\u00adла у баш\u00adни.</p>'],
    ['список в конце', '<p>Иней</p><ul><li><p>пункт</p></li></ul>'],
    ['заголовок, выделение и разрыв', '<h2>Иней</h2><p><strong>Иней</strong> и <em>Стен</em><br>вторая строка</p><hr><blockquote><p>цитата</p></blockquote>'],
  ])('замена по книге узнаёт свой текст: %s', async (_name, html) => {
    let editor: Editor | null = null;
    root = createRoot(document.createElement('div'));
    await act(async () => {
      root!.render(
        <SearchJumpContext.Provider value={{ jump: null, done: () => {} }}>
          <RichEditor value={html} onChange={() => {}} contentKey="c1" contentReady onEditor={(e) => { if (e) editor = e; }} />
        </SearchJumpContext.Provider>,
      );
    });
    await vi.waitFor(() => expect(editor).not.toBeNull());
    let handled: string | false = false;
    await act(async () => { handled = applyOpenEditorReplace('chapter', 'c1', '<p>другое</p>', html); });
    expect(handled).toBe('applied');
  });
});
