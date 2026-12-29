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

const loc = (id: string, x: number): Location =>
  ({ id, name: id, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;
const road = { id: 'c1', from_id: 'a', to_id: 'b', label: 'Тракт', style: 'road' } as unknown as LocationConnection;

let root: Root;
let host: HTMLDivElement;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // В jsdom захвата указателя нет; в браузере из-за него pointerup приходит холсту, а не линии.
  HTMLElement.prototype.setPointerCapture = () => {};
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('WorldMap: щелчок по линии связи', () => {
  it.each(['place', 'pan'] as const)('в режиме %s открывает связь и не создаёт место', (mode) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const noop = () => {};
    const onCreate = vi.fn();
    act(() => {
      root.render(createElement(WorldMap, {
        locations: [loc('a', 0.2), loc('b', 0.8)], connections: [road], bgUrl: null, mode,
        onUpdate: noop, onCreate, onDelete: noop, onCreateConnection: async () => undefined,
        onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
      }));
    });
    const line = host.querySelector('[data-conn-id="c1"] path')!;
    const canvas = line.closest('svg')!.parentElement!;
    const pointer = (type: string) => new MouseEvent(type, { bubbles: true, button: 0, clientX: 0, clientY: 0 });
    act(() => { line.dispatchEvent(pointer('pointerdown')); });
    act(() => { canvas.dispatchEvent(pointer('pointerup')); });

    expect(onCreate).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Название связи"]')?.value).toBe('Тракт');
  });
});

describe('WorldMap: связь между уже соединёнными местами', () => {
  const connect = async (connections: LocationConnection[]) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const noop = () => {};
    const onCreateConnection = vi.fn(async () => undefined);
    act(() => {
      root.render(createElement(WorldMap, {
        locations: [loc('a', 0.2), loc('b', 0.8)], connections, bgUrl: null, mode: 'connect',
        onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection,
        onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
      }));
    });
    // Обратный порядок: линия «б — а» та же самая.
    for (const id of ['b', 'a']) await act(async () => { host.querySelector<HTMLButtonElement>(`[data-loc-list-id="${id}"]`)!.click(); });
    return onCreateConnection;
  };

  it('такая же дорога без названия уже есть: открывается она, вторая поверх не ложится', async () => {
    expect(await connect([{ ...road, label: '' }])).not.toHaveBeenCalled();
    expect(host.querySelector('input[aria-label="Название связи"]')).not.toBeNull();
  });

  it.each([['река', { ...road, label: '', style: 'river' as const }], ['подписанная дорога', road]])('есть %s: новую связь провести можно', async (_, conn) => {
    expect(await connect([conn])).toHaveBeenCalledWith('b', 'a');
  });
});
