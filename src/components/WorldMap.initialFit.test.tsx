// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

let mockMobile = false;
let mockTablet = false;
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: mockMobile, isTablet: mockMobile || mockTablet }) }));

const loc = (id: string, x: number): Location =>
  ({ id, name: id, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;

/** Подсказка в две строки (42 px) и отступ под ней (16 px). */
const HINT_STRIP = 58;

const observers: (() => void)[] = [];
const resized = () => observers.forEach((cb) => cb());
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
  mockTablet = false;
  observers.length = 0;
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function setBox(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
  } as DOMRect);
}

function view() {
  const svg = host.querySelector<SVGSVGElement>('svg[viewBox="0 0 1600 900"]')!;
  return { x: parseFloat(svg.style.left), y: parseFloat(svg.style.top), scale: parseFloat(svg.style.width) / 1600 };
}

function renderWithBox(width: number, height: number, isMobile: boolean, readOnly = false) {
  mockMobile = isMobile;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setBox(width, height);
  const noop = () => {};
  act(() => {
    root.render(createElement(WorldMap, {
      locations: [loc('west', 0.08), loc('east', 0.92)], connections: [], bgUrl: null, mode: 'place', readOnly,
      onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
      onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
    }));
  });
  return view();
}

describe('WorldMap: начальный масштаб (B-27)', () => {
  it('на портретном планшете (isMobile=false, 374×1136) вписывает карту целиком, включая крайние локации', () => {
    const { x, scale } = renderWithBox(374, 1136, false);
    const westPx = x + 0.08 * 1600 * scale;
    const eastPx = x + 0.92 * 1600 * scale;
    expect(westPx).toBeGreaterThan(0);
    expect(eastPx).toBeLessThan(374);
  });

  it('на портретном телефоне (isMobile=true, 390×780) масштабирует по высоте над полосой подсказки', () => {
    const { y, scale } = renderWithBox(390, 780, true);
    expect(scale).toBeCloseTo((780 - HINT_STRIP) / 900, 4);
    expect(y).toBe(0);
  });

  it('на портретном телефоне весь низ карты виден: место у края не лежит под подсказкой', () => {
    const { y, scale } = renderWithBox(320, 504, true);
    expect(y + 900 * scale).toBeLessThanOrEqual(504 - HINT_STRIP);
  });

  describe('высота холста изменилась: закрыли баннер о куки, повернули экран', () => {
    const resize = (width: number, height: number) => {
      setBox(width, height);
      act(resized);
    };
    const svg = () => host.querySelector<SVGSVGElement>('svg[viewBox="0 0 1600 900"]')!;

    it('нетронутая карта вписывается заново, без пустой полосы снизу', () => {
      renderWithBox(390, 668, true);
      resize(390, 800);
      expect(parseFloat(svg().style.width) / 1600).toBeCloseTo((800 - HINT_STRIP) / 900, 4);
    });

    it('масштаб и сдвиг, выбранные автором, не сбрасываются', () => {
      renderWithBox(390, 668, true);
      const canvas = svg().parentElement!;
      act(() => { canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })); });
      const chosen = svg().style.width;
      expect(parseFloat(chosen) / 1600).not.toBeCloseTo((668 - HINT_STRIP) / 900, 4);
      resize(390, 800);
      expect(svg().style.width).toBe(chosen);
    });
  });

  it('в режиме чтения на телефоне все места видны и не закрыты подсказкой', () => {
    const { x, y, scale } = renderWithBox(320, 333, true, true);
    expect(x + 0.08 * 1600 * scale).toBeGreaterThan(0);
    expect(x + 0.92 * 1600 * scale).toBeLessThan(320);
    expect(y + 0.5 * 900 * scale + 17 * scale + 12).toBeLessThan(333 - 16 - 42); // подсказка в две строки
  });

  it('в режиме чтения на планшете рядом с меню вписывает места, а не всю карту с полями', () => {
    mockTablet = true;
    const { x, scale } = renderWithBox(374, 1136, false, true);
    expect(scale).toBeGreaterThan((374 / 1600) * 0.85);
    expect(x + 0.08 * 1600 * scale).toBeGreaterThan(0);
    expect(x + 0.92 * 1600 * scale).toBeLessThan(374);
  });

  // Шрифт загрузился — кнопки над картой перенеслись, холст стал ниже; то же при повороте телефона.
  it('в режиме чтения перевписывает карту под новый размер холста, пока её не двигали', () => {
    renderWithBox(320, 500, true, true);
    setBox(320, 200);
    act(resized);
    expect(view().y + 0.5 * 900 * view().scale + 17 * view().scale + 12).toBeLessThan(200 - 16 - 42);
  });

  it('сдвинутую читателем карту смена размера не трогает', () => {
    renderWithBox(320, 500, true, true);
    const canvas = host.querySelector('svg[viewBox="0 0 1600 900"]')!.parentElement!;
    act(() => { canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 10, clientY: 10, bubbles: true, cancelable: true })); });
    const moved = view();
    setBox(320, 200);
    act(resized);
    expect(view()).toEqual(moved);
  });

  it('в режиме чтения на телефоне место нажимается в круге 44 px при любом масштабе', () => {
    const { scale } = renderWithBox(320, 333, true, true);
    const area = host.querySelector('[data-loc-id="west"] circle[fill="transparent"]')!;
    expect(Number(area.getAttribute('r')) * 2 * scale).toBeCloseTo(44);
  });
});
