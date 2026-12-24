// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { COVERS, CoverPicker } from './CoverPicker';

let root: Root;
let host: HTMLDivElement;

function mount(uploading = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(CoverPicker, { value: COVERS[0], onChange: vi.fn(), onFileSelect: vi.fn(), uploading })); });
  return host.querySelector<HTMLInputElement>('input[type=file]')!;
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('CoverPicker с клавиатуры', () => {
  it('до своей обложки можно дойти клавишей Tab, и она названа', () => {
    const input = mount();
    // display:none убирает поле из обхода по Tab.
    expect(input.style.display).toBe('');
    expect(input.className).toBe('sr-only');
    expect(input.getAttribute('aria-label')).toBe('Загрузить свою обложку');
  });

  it('пока файл грузится, фокус остаётся на поле, но второй файл выбрать нельзя', () => {
    const input = mount(true);
    expect(input.disabled).toBe(false);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    input.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('рамку фокуса не перебивает встроенный стиль', () => {
    mount();
    for (const el of host.querySelectorAll<HTMLElement>('.cover-swatch, .cover-upload-tile')) expect(el.style.outline).toBe('');
  });
});
