// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { onCreate, data } = vi.hoisted(() => ({ onCreate: vi.fn(), data: { stamps: [] as { id: string }[] } }));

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
    useStamps: () => ({ data: data.stamps }),
  };
});
vi.mock('../lib/useMapMutations', () => ({ useMapMutations: () => ({ onCreate }) }));
vi.mock('../components/Chrome', () => ({
  WithMode: (p: { children: ReactNode }) => createElement('div', null, p.children),
  Sidebar: () => null,
}));
vi.mock('../components/WorldMap', () => ({ WorldMap: () => null }));
vi.mock('../components/MapStyleModal', () => ({ MapStyleModal: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));

import MapScreen from './Map';

let root: Root;
let host: HTMLDivElement;

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { act(() => root.unmount()); host.remove(); data.stamps = []; });

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(MemoryRouter, { initialEntries: ['/books/b/map'] },
      createElement(Routes, null, createElement(Route, { path: '/books/:id/map', element: createElement(MapScreen) }))));
  });
}

describe('Пустая карта мира', () => {
  it('в режиме рельефа карточка не закрывает середину холста', () => {
    mount();
    const stampMode = [...host.querySelectorAll('button')]
      .find((b) => `${b.textContent} ${b.title} ${b.getAttribute('aria-label')}`.includes('Рельеф'))!;

    act(() => { stampMode.click(); });

    expect(host.textContent).not.toContain('Карта мира ждёт');
  });

  it('карта со штампами уже не пустая: карточки нет', () => {
    data.stamps = [{ id: 's1' }];
    mount();

    expect(host.textContent).not.toContain('Карта мира ждёт');
  });

  it('слой с подсказкой пропускает клики к холсту и сам локаций не создаёт', () => {
    mount();
    const title = [...host.querySelectorAll('div')].find((el) => el.textContent === 'Карта мира ждёт')!;
    const card = title.parentElement!;
    const layer = card.parentElement!;

    act(() => { layer.click(); });

    // Холст сам переводит клик в доли 0–1; слой раньше подставлял пиксели (800, 450).
    expect(onCreate).not.toHaveBeenCalled();
    expect(layer.style.pointerEvents).toBe('none');
    expect(card.style.pointerEvents).toBe('auto');
  });
});
