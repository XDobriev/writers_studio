// @vitest-environment jsdom
// Сбой фонового обновления не прячет карту: место, которое сейчас правят, остаётся открытым.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Query = { data: unknown; error: Error | null };
const query = vi.hoisted(() => ({ locations: {} as Query, connections: {} as Query }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b', user_id: 'u', title: 'Книга', map_bg_url: null, map_template: null } }),
  useLocations: () => query.locations,
  useConnections: () => query.connections,
  useStamps: () => ({ data: [] }),
}));
vi.mock('../lib/useLocationChapters', () => ({ useLocationChapters: () => ({ byLocation: new Map(), isPending: false }) }));
const removeLocation = vi.hoisted(() => vi.fn());
vi.mock('../lib/useMapMutations', () => ({ useMapMutations: () => ({ onDeleteConfirmed: removeLocation }) }));
vi.mock('../components/WorldMap', () => ({
  WorldMap: (p: { onDelete: (id: string) => void }) => <><textarea aria-label="Описание места" /><button onClick={() => p.onDelete('l1')}>УДАЛИТЬ МЕСТО</button></>,
}));
vi.mock('../components/Chrome', () => ({ WithMode: ({ children }: { children: ReactNode }) => children, Sidebar: () => null }));
vi.mock('../components/BookLoadError', () => ({ BookLoadError: () => <p>Ошибка загрузки</p> }));
vi.mock('../components/MapStyleModal', () => ({ MapStyleModal: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));

import MapScreen from './Map';

let root: Root;
let host: HTMLElement;
const ok = (): Query => ({ data: [], error: null });
const render = () => act(() => root.render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/books/b/map']}>
    <Routes><Route path="/books/:id/map" element={<MapScreen />} /></Routes>
  </MemoryRouter></QueryClientProvider>,
));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  query.locations = ok(); query.connections = ok();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it.each(['locations', 'connections'] as const)('%s: обновление сорвалось — карта остаётся той же', (name) => {
  render();
  const field = host.querySelector('textarea');
  expect(field).toBeTruthy();
  query[name] = { data: [], error: new Error('сбой') };
  render();
  expect(host.textContent).not.toContain('Ошибка загрузки');
  expect(host.querySelector('textarea')).toBe(field);
});

it('место не удалилось — окно остаётся и называет причину, после удачи закрывается', async () => {
  removeLocation.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce(undefined);
  render();
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'УДАЛИТЬ МЕСТО')!.click());
  const confirm = () => document.querySelector('[role="alertdialog"]');
  const yes = () => act(async () => { [...confirm()!.querySelectorAll('button')].at(-1)!.click(); });
  await yes();
  expect(removeLocation).toHaveBeenCalledWith('l1');
  expect(confirm()?.querySelector('[role="alert"]')).toBeTruthy();
  await yes();
  expect(removeLocation).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(confirm()).toBeNull());
});

it.each(['locations', 'connections'] as const)('%s: данных нет — показывает ошибку', (name) => {
  query[name] = { data: undefined, error: new Error('сбой') };
  render();
  expect(host.textContent).toContain('Ошибка загрузки');
});
