// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Hyphenation } from './Hyphenation';

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

describe('Hyphenation: виджеты переноса в DOM', () => {
  it('каждый мягкий перенос лежит в обёртке-виджете, а не голым текстом', () => {
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit, Hyphenation],
      content: '<p>Картограф переписывала контуры озера</p>',
    });
    const walker = document.createTreeWalker(editor.view.dom, NodeFilter.SHOW_TEXT);
    const hyphens: Node[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.textContent === '­') hyphens.push(n);
    }
    expect(hyphens.length).toBeGreaterThan(0);
    for (const n of hyphens) {
      // jsdom не отражает contentEditable в атрибут — проверяем обёртку по классу библиотеки.
      expect(n.parentElement?.classList.contains('ProseMirror-widget')).toBe(true);
    }
  });
});
