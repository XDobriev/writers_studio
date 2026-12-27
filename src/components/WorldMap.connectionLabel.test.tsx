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

function mount(connections: LocationConnection[], locations = [loc('a', 'Север', 0.2), loc('b', 'Юг', 0.8)], readOnly = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const noop = () => {};
  act(() => {
    root.render(createElement(WorldMap, {
      locations, connections, bgUrl: null, mode: 'pan', readOnly,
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

  // Размер подписи на экране = размер в координатах карты × масштаб вписывания.
  function fitInto(width: number, height: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect);
    mount([conn('Королевский тракт')]);
    const svg = host.querySelector<SVGSVGElement>('svg[viewBox="0 0 1600 900"]')!;
    const scale = parseFloat(svg.style.width) / 1600;
    const name = host.querySelector('[data-loc-id="a"] text:last-of-type')!;
    const road = host.querySelector('[data-conn-id="c1"] text');
    vi.restoreAllMocks();
    return {
      namePx: Number(name.getAttribute('font-size')) * scale,
      roadPx: road && Number(road.getAttribute('font-size')) * scale,
    };
  }

  it('на планшете название места не мельче 10 px, а дороги не подписаны: им негде встать', () => {
    const { namePx, roadPx } = fitInto(374, 1136);
    expect(namePx).toBeCloseTo(10);
    expect(roadPx).toBeNull();
  });

  it('на компьютере читаются обе подписи', () => {
    const { namePx, roadPx } = fitInto(995, 856);
    expect(namePx).toBeCloseTo(10);
    expect(roadPx).toBeCloseTo(10);
  });

  // Подпись на экране постоянные 10 px, а места сближаются вместе с картой: длинная дорога между близкими местами наезжает.
  describe('подпись дороги легла бы на название места', () => {
    const near = [loc('a', 'Сольва', 0.43), { ...loc('b', 'Серая Цапля', 0.56), y: 0.64 } as Location];
    const labelAt = (width: number, height: number, readOnly: boolean) => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
        { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect);
      mount([conn('Северный тракт')], near, readOnly);
      const text = host.querySelector('[data-conn-id="c1"] text')?.textContent ?? null;
      vi.restoreAllMocks();
      return text;
    };

    it('в демо появляется после приближения', () => {
      expect(labelAt(700, 800, true)).toBeNull(); // масштаб 0,37
      act(() => root.unmount()); host.remove();
      expect(labelAt(1600, 900, true)).toBe('Северный тракт'); // масштаб 0,85
    });

    // Автор решил бы, что название дороги потерялось: у него она не прячется.
    it('на карте автора видна всегда', () => {
      expect(labelAt(700, 800, false)).toBe('Северный тракт');
    });
  });

  it('на крупной карте подпись растёт вместе с ней', () => {
    expect(fitInto(3200, 1800).namePx).toBeCloseTo(12 * 1.7);
  });

  // Название соседа, нарисованное поверх точки, перехватывало бы нажатие по ней.
  it('все названия мест лежат под всеми точками', () => {
    mount([]);
    const names = [...host.querySelectorAll('[data-loc-id] text[font-weight="500"]')];
    const pins = [...host.querySelectorAll('[data-loc-id] circle[r="16"]')];
    expect([names.length, pins.length]).toEqual([2, 2]);
    for (const name of names) for (const pin of pins) {
      expect(name.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('без подписи текста нет', () => {
    mount([conn('')]);
    expect(host.querySelector('[data-conn-id="c1"] text')).toBeNull();
  });

  it('переименование локации сразу вызывает onPatchLocal до debounce сохранения (B-53)', () => {
    const onPatchLocal = vi.fn();
    const onUpdate = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const noop = () => {};
    act(() => {
      root.render(createElement(WorldMap, {
        locations: [loc('a', 'Северный дозор', 0.2)], connections: [], bgUrl: null, mode: 'place',
        initialSelectedId: 'a',
        onUpdate, onPatchLocal, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
        onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
      }));
    });

    const input = host.querySelector<HTMLInputElement>('input[aria-label="Название локации"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setValue.call(input, 'Полярный дозор');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(onPatchLocal).toHaveBeenCalledWith('a', { name: 'Полярный дозор' });
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
