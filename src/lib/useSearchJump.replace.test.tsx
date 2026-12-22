// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { applyOpenEditorReplace } from './bookSearchStore';
import { editorSchemaExtensions } from './editorSchema';
import { keepSpaces } from './keepSpaces';
import { SearchJumpContext } from './searchJump';
import { stripSoftHyphensFromHtml } from './softHyphens';
import { useSearchJump } from './useSearchJump';

let cleanup: (() => void) | null = null;
afterEach(() => { cleanup?.(); cleanup = null; });

function openEditor(content: string) {
  const editor = new Editor({ extensions: editorSchemaExtensions(), content });
  const host = document.createElement('div');
  const root = createRoot(host);
  function Harness() {
    useSearchJump(editor, editor, 'c1');
    return null;
  }
  act(() => {
    root.render(createElement(SearchJumpContext.Provider, { value: { jump: null, done: () => {} } }, createElement(Harness)));
  });
  cleanup = () => { act(() => root.unmount()); editor.destroy(); };
  return editor;
}

describe('замена по книге в открытой главе', () => {
  const found = '<p>Иней ждала у башни.</p>';
  const next = '<p>Рута ждала у башни.</p>';

  it('подставляет новый текст, когда глава не менялась с момента поиска', () => {
    const editor = openEditor(found);
    expect(applyOpenEditorReplace('chapter', 'c1', next, found)).toBe('applied');
    expect(editor.getText()).toBe('Рута ждала у башни.');
  });

  it('не затирает текст, изменившийся после поиска', () => {
    // Другая вкладка дописала абзац, и открытый редактор уже получил его.
    const editor = openEditor('<p>Иней ждала у башни.</p><p>Дописано в другой вкладке.</p>');
    expect(applyOpenEditorReplace('chapter', 'c1', next, found)).toBe('stale');
    expect(editor.getText()).toContain('Дописано в другой вкладке.');
    expect(editor.getText()).toContain('Иней');
  });

  it.each<[string, (editor: Editor) => void]>([
    ['пробел в конце абзаца', (e) => e.view.dispatch(e.state.tr.insertText(' ', e.state.doc.content.size - 1))],
    ['пробел в начале абзаца', (e) => e.view.dispatch(e.state.tr.insertText(' ', 1))],
    ['цвет текста из тулбара', (e) => e.chain().setTextSelection({ from: 1, to: 5 }).setColor('#ef4444').run()],
  ])('узнаёт свой только что набранный текст: %s', (_name, change) => {
    const editor = openEditor(found);
    act(() => { change(editor); });
    // Ровно то, что редактор отдаёт наружу при правке и что потом читает поиск.
    const saved = keepSpaces(stripSoftHyphensFromHtml(editor.getHTML()));
    expect(applyOpenEditorReplace('chapter', 'c1', next, saved)).toBe('applied');
    expect(editor.getText()).toBe('Рута ждала у башни.');
  });

  it('чужую главу не берёт', () => {
    openEditor(found);
    expect(applyOpenEditorReplace('chapter', 'c2', next, found)).toBe(false);
  });
});
