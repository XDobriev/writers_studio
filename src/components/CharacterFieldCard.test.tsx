// @vitest-environment jsdom
// «Предыстория» и другие поля героя растут вместе с текстом, а не показывают пять строк из двадцати.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CharacterFieldCard } from './CharacterFieldCard';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([false, true])('высота поля следует за текстом и шириной окна (только чтение: %s)', (readOnly) => {
  let width = 400;
  let resized = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resized = cb; }
    observe() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return ((this as HTMLTextAreaElement).value.length * 400) / width;
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = (value: string) => act(() => root.render(<CharacterFieldCard label="Предыстория" value={value} onChange={() => {}} readOnly={readOnly} />));
  const height = () => host.querySelector('textarea')!.style.height;
  show('а'.repeat(472));
  expect(height()).toBe('472px');
  show('а'.repeat(120)); // открыли другого героя
  expect(height()).toBe('120px');
  width = 200; // повернули телефон
  act(() => resized());
  expect(height()).toBe('240px');
  act(() => root.unmount());
});
