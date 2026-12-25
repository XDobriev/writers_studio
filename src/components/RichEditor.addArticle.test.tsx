// @vitest-environment jsdom
// «В энциклопедию» в панели над выделением.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AddArticleContext, type AddArticle } from '../lib/articleMentions';
import { RichEditor, type Editor } from './RichEditor';

vi.mock('@tiptap/react/menus', () => ({ BubbleMenu: ({ children }: { children: unknown }) => children }));

let root: Root;
let host: HTMLDivElement;
let editor: Editor;
const onChange = vi.fn();
async function open(add: AddArticle | null) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(createElement(AddArticleContext.Provider, { value: add },
    createElement(RichEditor, {
      value: '<p>Сегодня приёмный день, сказал он.</p><p>Второй абзац.</p>',
      onChange, contentKey: 'c1', onEditor: (e: Editor | null) => { if (e) editor = e; },
    }))));
  editor.view.coordsAtPos = () => ({ left: 10, right: 20, top: 30, bottom: 50 });
}
const select = (from: number, to: number) => act(async () => { editor.commands.setTextSelection({ from, to }); });
const button = () => host.querySelector<HTMLButtonElement>('.bubble-article');
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

it('отдаёт очищенное название и место выделения, текст главы не меняет', async () => {
  const add = vi.fn();
  await open(add);
  await select(8, 23);
  expect(button()!.textContent).toContain('В энциклопедию');
  await act(async () => button()!.click());
  expect(add).toHaveBeenCalledWith('Приёмный день', { left: 10, top: 30, bottom: 50 });
  expect(onChange).not.toHaveBeenCalled();
});

it('выделение из двух абзацев: кнопки нет, форматирование остаётся', async () => {
  await open(vi.fn());
  await select(9, 45);
  expect(host.querySelector('.bubble-menu')).not.toBeNull();
  expect(button()).toBeNull();
});

it('выделение изменилось: кнопка берёт новое', async () => {
  const add = vi.fn();
  await open(add);
  await select(9, 45);
  await select(1, 8);
  await act(async () => button()!.click());
  expect(add).toHaveBeenCalledWith('Сегодня', expect.anything());
});

it('некому добавлять (демо, читатель) — кнопки нет', async () => {
  await open(null);
  await select(9, 23);
  expect(host.querySelector('.bubble-menu')).not.toBeNull();
  expect(button()).toBeNull();
});
