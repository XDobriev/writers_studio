// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

const SCREEN = 760;
let root: Root;
let viewport: EventTarget & { offsetTop: number; height: number; scale: number };

/** Клавиатура iPhone: видимая часть меньше и может быть сдвинута, размер страницы прежний. */
const show = (height: number, offsetTop = 0, scale = 1) => act(async () => {
  Object.assign(viewport, { height, offsetTop, scale });
  viewport.dispatchEvent(new Event('resize'));
});
const scrim = () => document.querySelector<HTMLElement>('.dialog-scrim')!;
const inset = () => [scrim().style.getPropertyValue('--kb-top'), scrim().style.getPropertyValue('--kb-bottom')];

beforeEach(async () => {
  viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: SCREEN, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: SCREEN } as DOMRect);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<Dialog open onClose={() => {}} label="Паспорт"><input aria-label="Цель" /></Dialog>));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('окно и клавиатура телефона', () => {
  it('окно остаётся в видимой части, поле под курсором — на виду; без клавиатуры всё как было', async () => {
    const input = document.querySelector('input')!;
    input.focus();
    await show(433, 120);
    expect(inset()).toEqual(['120px', '207px']);
    expect(scrim().hasAttribute('data-keyboard')).toBe(true);
    expect(vi.mocked(input.scrollIntoView)).toHaveBeenCalled();

    await show(SCREEN);
    expect(inset()).toEqual(['0px', '0px']);
    expect(scrim().hasAttribute('data-keyboard')).toBe(false);
  });

  it('свёрнутая панель браузера и увеличение пальцами окно не сжимают', async () => {
    await show(SCREEN - 80);
    expect(inset()).toEqual(['0px', '0px']);
    await show(300, 200, 2);
    expect(inset()).toEqual(['0px', '0px']);
  });
});
