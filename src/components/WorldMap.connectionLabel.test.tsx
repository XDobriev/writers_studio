// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';
import type { LocationConnection } from '../lib/connections';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

const loc = (id: string, name: string, x: number): Location =>
  ({ id, name, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;
const conn = (label: string): LocationConnection =>
  ({ id: 'c1', from_id: 'a', to_id: 'b', label, style: 'road' }) as unknown as LocationConnection;

let root: Root;
let host: HTMLDivElement;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function mount(connections: LocationConnection[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const noop = () => {};
  act(() => {
    root.render(createElement(WorldMap, {
      locations: [loc('a', 'Север', 0.2), loc('b', 'Юг', 0.8)], connections, bgUrl: null, mode: 'pan',
      onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
      onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
    }));
  });
}

describe('WorldMap: подписи дорог (B-27)', () => {
  it('показывает подпись дороги на экране, а не только в PNG', () => {
    mount([conn('Королевский тракт')]);
    expect(host.querySelector('[data-conn-id="c1"] text')?.textContent).toBe('Королевский тракт');
  });

  it('без подписи текста нет', () => {
    mount([conn('')]);
    expect(host.querySelector('[data-conn-id="c1"] text')).toBeNull();
  });
});
