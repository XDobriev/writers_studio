// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';
import type { LocationConnection } from '../lib/connections';

let mockMobile = false;
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: mockMobile }) }));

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
afterEach(() => { mockMobile = false; act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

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

describe('WorldMap: начальный масштаб (B-27)', () => {
  const renderWithBox = (width: number, height: number, isMobile: boolean) => {
    mockMobile = isMobile;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
    } as DOMRect);
    const noop = () => {};
    act(() => {
      root.render(createElement(WorldMap, {
        locations: [loc('west', 0.08), loc('east', 0.92)], connections: [], bgUrl: null, mode: 'place',
        onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
        onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
      }));
    });
    const svg = host.querySelector<SVGSVGElement>('svg[viewBox="0 0 1600 900"]')!;
    return {
      x: parseFloat(svg.style.left),
      y: parseFloat(svg.style.top),
      scale: parseFloat(svg.style.width) / 1600,
    };
  };

  it('на портретном планшете (isMobile=false, 374×1136) вписывает карту целиком, включая крайние локации', () => {
    const { x, scale } = renderWithBox(374, 1136, false);
    // Крайние локации (0.08 и 0.92 от 1600 px) обе попадают внутрь контейнера 0..374.
    const westPx = x + 0.08 * 1600 * scale;
    const eastPx = x + 0.92 * 1600 * scale;
    expect(westPx).toBeGreaterThan(0);
    expect(eastPx).toBeLessThan(374);
  });

  it('на портретном телефоне (isMobile=true, 390×780) по-прежнему масштабирует по высоте', () => {
    const { y, scale } = renderWithBox(390, 780, true);
    expect(scale).toBeCloseTo(780 / 900, 4);
    expect(y).toBe(0);
  });
});
