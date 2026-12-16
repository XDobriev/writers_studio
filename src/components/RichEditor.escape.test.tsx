// @vitest-environment jsdom
// Escape из текста главы доходит до страницы: по нему выходят из «Фокуса» (B-55).
// ProseMirror сам помечает Escape обработанным, и `defaultPrevented` выглядел так, будто клавишу забрало окно поверх.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RichEditor } from './RichEditor';

it('Escape в тексте не помечается обработанным', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(RichEditor, { value: '<p>Текст</p>', onChange: () => {}, contentKey: 'c1' }));
  });
  const escape = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
  await act(async () => { host.querySelector('.tiptap')!.dispatchEvent(escape); });
  expect(escape.defaultPrevented).toBe(false);
  act(() => root.unmount());
  host.remove();
});
