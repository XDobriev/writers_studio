// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { onCreate } = vi.hoisted(() => ({ onCreate: vi.fn() }));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/queries', () => {
  const book = { id: 'b', user_id: 'u', title: 'Книга', map_bg_url: null, map_template: null };
  const empty: never[] = [];
  return {
    useBook: () => ({ data: book }),
    useLocations: () => ({ data: empty, error: null }),
    useConnections: () => ({ data: empty, error: null }),
    useStamps: () => ({ data: empty }),
  };
});
vi.mock('../lib/useMapMutations', () => ({ useMapMutations: () => ({ onCreate }) }));
vi.mock('../components/Chrome', () => ({
  WithMode: (p: { children: ReactNode }) => createElement('div', null, p.children),
  Sidebar: () => null,
}));
vi.mock('../components/MapStyleModal', () => ({ MapStyleModal: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));

import MapScreen from './Map';

let root: Root;
let host: HTMLDivElement;

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLElement.prototype.setPointerCapture = () => {};
  // В jsdom размеров нет: без них масштаб холста нулевой и клик не переводится в доли.
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1600, height: 900 }) as DOMRect;
});
beforeEach(() => {
  onCreate.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(MemoryRouter, { initialEntries: ['/books/b/map'] },
      createElement(Routes, null, createElement(Route, { path: '/books/:id/map', element: createElement(MapScreen) }))));
  });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function parts() {
  const title = [...host.querySelectorAll('div')].find((el) => el.textContent === 'Карта мира ждёт')!;
  const card = title.parentElement!;
  const layer = card.parentElement!;
  const canvas = layer.parentElement!;
  return { card, layer, canvas };
}

function press(el: Element) {
  act(() => {
    for (const type of ['pointerdown', 'pointerup']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 800, clientY: 450 }));
    }
  });
}

describe('Пустая карта мира', () => {
  it('подсказка центрируется по холсту, а не по холсту вместе со списком локаций', () => {
    const { canvas } = parts();

    expect(canvas.querySelector(':scope > svg')).not.toBeNull();
    expect(canvas.textContent).not.toContain('Локаций пока нет');
  });

  it('нажатие на карточку не создаёт локацию, нажатие мимо неё — создаёт', () => {
    const { card, layer, canvas } = parts();

    press(card);
    expect(onCreate).not.toHaveBeenCalled();

    // Слой пропускает клики к холсту: тот сам переводит точку клика в доли 0–1.
    expect(layer.style.pointerEvents).toBe('none');
    expect(card.style.pointerEvents).toBe('auto');
    press(canvas.querySelector(':scope > svg')!);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});
