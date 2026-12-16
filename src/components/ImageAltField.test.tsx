// @vitest-environment jsdom
// Описание картинки главы: поле появляется у выбранной картинки и сохраняется в тексте (B-55).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RichEditor, type Editor } from './RichEditor';

// Настоящая панель живёт вне дерева, пока её не покажет позиционирование; здесь важно, есть ли она вообще.
vi.mock('@tiptap/react/menus', () => ({ BubbleMenu: ({ children }: { children: unknown }) => children }));

let root: Root;
let host: HTMLDivElement;
let editor: Editor;

async function open(onChange: (html: string) => void) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(RichEditor, {
      value: '<p>До</p><img src="https://x.test/a.png"><p>После</p>',
      onChange, contentKey: 'c1', ariaLabel: 'Текст главы — Маяк',
      onEditor: (e: Editor | null) => { if (e) editor = e; },
    }));
  });
}
const field = () => host.querySelector<HTMLInputElement>('input');
const selectImage = () => act(async () => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => { if (node.type.name === 'image') at = pos; });
  editor.commands.setNodeSelection(at);
});

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('описание картинки', () => {
  it('поле есть только у выбранной картинки, введённое попадает в HTML, картинка остаётся выбранной', async () => {
    const onChange = vi.fn();
    await open(onChange);
    expect(field()).toBeNull();

    await selectImage();
    expect(field()!.closest('label')!.textContent).toContain('Описание картинки');

    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(field(), 'Маяк в шторм');
      field()!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('alt="Маяк в шторм"'));
    expect(field()!.value).toBe('Маяк в шторм');
  });

  it('над выбранной картинкой нет панели форматирования', async () => {
    await open(() => {});
    await act(async () => { editor.commands.setTextSelection({ from: 1, to: 3 }); });
    expect(host.querySelector('.bubble-menu')).not.toBeNull();

    await selectImage();
    expect(host.querySelector('.bubble-menu:not(.bubble-menu--leaving)')).toBeNull();
  });

  it('у поля текста есть имя для программы чтения с экрана', async () => {
    await open(() => {});
    const box = host.querySelector('.tiptap')!;
    expect(box.getAttribute('aria-label')).toBe('Текст главы — Маяк');
    expect(box.getAttribute('role')).toBe('textbox');
    expect(box.getAttribute('aria-multiline')).toBe('true');
  });
});
