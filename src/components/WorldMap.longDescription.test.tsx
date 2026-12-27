// @vitest-environment jsdom
// С длинным описанием карточка места уходила за край карты вместе с кнопками «Снять с карты» и «Удалить».
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

const place = { id: 'a', name: 'Маяк', type: 'city', x: 0.3, y: 0.9, role: '', description: 'Башня. '.repeat(100), size: 1 } as unknown as Location;

let root: Root;
let host: HTMLDivElement;
beforeAll(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe.each([false, true])('WorldMap: карточка места, только чтение: %s', (readOnly) => {
  it('прокручивается сама: колесо над ней не масштабирует карту', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const noop = () => {};
    act(() => {
      root.render(createElement(WorldMap, {
        locations: [place], connections: [], bgUrl: null, mode: 'place', initialSelectedId: 'a', readOnly,
        onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
        onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
      }));
    });
    const card = host.querySelector('.map-card-slot > .map-card')!;
    expect(card.textContent).toContain('Город');
    const wheel = (target: Element) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
      act(() => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(wheel(card.querySelector('button')!)).toBe(false);
    expect(wheel(host.querySelector('[data-loc-id="a"]')!)).toBe(true);
  });
});

it('карточка не выше карты', () => {
  const css = readFileSync('src/styles/design-system.css', 'utf8');
  expect(css).toMatch(/\.map-card \{[^}]*max-height: 100%; overflow-y: auto/);
});
