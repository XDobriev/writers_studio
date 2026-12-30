// @vitest-environment jsdom
// Пока поле сжато для замера, родитель держит высоту: иначе прокрутка прыгает при наборе в середине длинного текста.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAutoResize } from './useAutoResize';

function Field({ value }: { value: string }) {
  const ref = useAutoResize(value);
  return <div style={{ minHeight: 64 }}><textarea ref={ref} value={value} readOnly /></div>;
}

afterEach(() => vi.restoreAllMocks());

it('высота следует за текстом, а родитель на время замера не сжимается', () => {
  const held: string[] = [];
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this instanceof HTMLTextAreaElement ? 0 : 900;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    held.push(this.parentElement!.style.minHeight);
    return (this as HTMLTextAreaElement).value.length;
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<Field value={'а'.repeat(300)} />));
  act(() => root.render(<Field value={'а'.repeat(120)} />));
  expect(host.querySelector('textarea')!.style.height).toBe('120px');
  expect(new Set(held)).toEqual(new Set(['900px']));
  expect(host.querySelector('div')!.style.minHeight).toBe('64px');
  act(() => root.unmount());
});
