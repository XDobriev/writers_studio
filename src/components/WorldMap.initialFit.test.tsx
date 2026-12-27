// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

let mockMobile = false;
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: mockMobile }) }));

const loc = (id: string, x: number): Location =>
  ({ id, name: id, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;

const observers: (() => void)[] = [];
let root: Root;
let host: HTMLDivElement;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { observers.push(cb); }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  mockMobile = false;
  observers.length = 0;
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function renderWithBox(width: number, height: number, isMobile: boolean) {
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
}

describe('WorldMap: начальный масштаб (B-27)', () => {
  it('на портретном планшете (isMobile=false, 374×1136) вписывает карту целиком, включая крайние локации', () => {
    const { x, scale } = renderWithBox(374, 1136, false);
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

  describe('высота холста изменилась: закрыли баннер о куки, повернули экран', () => {
    const resize = (width: number, height: number) => {
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
        x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
      } as DOMRect);
      act(() => { observers.forEach((cb) => cb()); });
    };
    const svg = () => host.querySelector<SVGSVGElement>('svg[viewBox="0 0 1600 900"]')!;

    it('нетронутая карта вписывается заново, без пустой полосы снизу', () => {
      renderWithBox(390, 668, true);
      resize(390, 800);
      expect(parseFloat(svg().style.width) / 1600).toBeCloseTo(800 / 900, 4);
    });

    it('масштаб и сдвиг, выбранные автором, не сбрасываются', () => {
      renderWithBox(390, 668, true);
      const canvas = svg().parentElement!;
      act(() => { canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })); });
      const chosen = svg().style.width;
      expect(parseFloat(chosen) / 1600).not.toBeCloseTo(668 / 900, 4);
      resize(390, 800);
      expect(svg().style.width).toBe(chosen);
    });
  });
});
