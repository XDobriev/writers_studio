// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UnsavedBanner } from './SaveStatusBanners';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Место плашки в редакторе: под шапкой и тулбаром. */
const OWN_TOP = 88;
let root: Root;
let host: HTMLDivElement;
let viewport: EventTarget & { offsetTop: number; scale: number };

const banner = () => host.querySelector<HTMLElement>('.save-banner--error')!;
const move = (offsetTop: number, scale = 1, event = 'scroll') => {
  Object.assign(viewport, { offsetTop, scale });
  viewport.dispatchEvent(new Event(event));
};

beforeEach(() => {
  viewport = Object.assign(new EventTarget(), { offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: OWN_TOP + Number(/translateY\((.+)px\)/.exec(this.style.transform)?.[1] ?? 0) } as DOMRect;
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('клавиатура сдвинула страницу: плашка о сбое держится у верхнего края видимой части', () => {
  act(() => root.render(<UnsavedBanner onRetry={() => {}} />));
  expect(banner().style.transform).toBe('');
  move(60, 1, 'resize'); // своё место ещё видно
  expect(banner().style.transform).toBe('');
  move(220);
  expect(banner().getBoundingClientRect().top).toBe(220);
  move(250); // сдвиг считается от своего места, а не от прошлого сдвига
  expect(banner().getBoundingClientRect().top).toBe(250);
  move(0);
  expect(banner().style.transform).toBe('');
});

it('сбой случился при открытой клавиатуре: плашка сразу на виду; увеличение пальцами её не двигает', () => {
  viewport.offsetTop = 220;
  act(() => root.render(<StrictMode><UnsavedBanner onRetry={() => {}} /></StrictMode>)); // эффект запускается дважды
  expect(banner().getBoundingClientRect().top).toBe(220);
  move(300, 2);
  expect(banner().style.transform).toBe('');
});
