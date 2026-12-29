// @vitest-environment jsdom
// Карточка открывается по pointerup, а щелчок того же касания браузер шлёт следом: он попадал
// в кнопку под пальцем и молча снимал место с карты или удалял рельеф.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false, isTablet: true }) }));

const place = { id: 'a', name: 'Порт', type: 'city', x: 0.5, y: 0.5, role: '', description: '', size: 1 } as unknown as Location;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const noop = () => {};
  act(() => root.render(createElement(WorldMap, {
    locations: [place], connections: [], bgUrl: null, mode: 'place', initialSelectedId: 'a',
    onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
    onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
  })));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** true — браузер пришлёт щелчок вслед за касанием. */
const clickFollows = (el: Element) => {
  let follows = true;
  act(() => { follows = el.dispatchEvent(new Event('touchend', { bubbles: true, cancelable: true })); });
  return follows;
};

describe('WorldMap: щелчок вслед за касанием', () => {
  it('после касания метки и пустого места карты не приходит, фокус из поля уходит', () => {
    const name = host.querySelector<HTMLInputElement>('[aria-label="Название локации"]')!;
    name.focus();
    expect(clickFollows(host.querySelector('[data-loc-id="a"]')!)).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(clickFollows(host.querySelector('svg[viewBox="0 0 1600 900"]')!.parentElement!)).toBe(false);
  });

  it('кнопки и поля карточки щелчок получают', () => {
    const remove = [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Снять с карты')!;
    expect(clickFollows(remove)).toBe(true);
    expect(clickFollows(host.querySelector('[aria-label="Название локации"]')!)).toBe(true);
  });
});
