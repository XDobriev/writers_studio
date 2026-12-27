// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';
import type { MapMode } from '../pages/Map';

const { screen } = vi.hoisted(() => ({ screen: { isMobile: false, isTouch: false } }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => screen }));

const loc = (id: string, x: number): Location =>
  ({ id, name: id, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;

let root: Root;
let host: HTMLDivElement;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLElement.prototype.setPointerCapture = () => {};
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const onCreate = vi.fn();
const onUpdate = vi.fn();
const onModeChange = vi.fn((mode: MapMode) => render(mode));
function mount(mode: MapMode, readOnly = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render(mode, readOnly);
}
function render(mode: MapMode, readOnly = false) {
  const noop = () => {};
  act(() => {
    root.render(createElement(WorldMap, {
      locations: [loc('Маяк', 0.2), loc('Порт', 0.8), { ...loc('Склеп', 0), x: null, y: null }], connections: [], bgUrl: null, mode, readOnly, onModeChange,
      onUpdate, onCreate, onDelete: noop, onCreateConnection: async () => undefined,
      onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
    }));
  });
}
const tap = (el: Element) => {
  act(() => { el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 800, clientY: 450 })); });
  act(() => { el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 800, clientY: 450 })); });
};

describe('WorldMap: подсказка под картой', () => {
  // Планшет шире 768 px — не isMobile, но мыши и клавиши Esc у него тоже нет.
  it.each([['телефон', true], ['планшет', false]])('%s: ни мыши, ни клавиатуры', (_, isMobile) => {
    Object.assign(screen, { isMobile, isTouch: true });
    for (const [mode, readOnly] of [['place', false], ['connect', false], ['pan', false], ['stamp', false], ['pan', true]] as const) {
      mount(mode, readOnly);
      expect(host.textContent).not.toMatch(/клик|мыш|Esc/i);
      act(() => root.unmount());
      host.remove();
    }
    mount('connect');
  });

  it('начатую связь на сенсорном экране отменяет касание пустой карты, и подсказка это говорит', () => {
    Object.assign(screen, { isMobile: false, isTouch: true });
    mount('connect');
    tap(host.querySelector('[data-loc-id="Маяк"]')!);
    expect(host.textContent).toContain('отмена — нажмите на пустое место');
    expect(host.textContent).not.toContain('Esc');
    tap(host.querySelector('svg')!.parentElement!);
    expect(host.textContent).toContain('нажмите на первую локацию');
  });

  it('с мышью остаются колесо и Esc', () => {
    Object.assign(screen, { isMobile: false, isTouch: false });
    mount('connect');
    tap(host.querySelector('[data-loc-id="Маяк"]')!);
    expect(host.textContent).toContain('Esc');
  });
});

describe('WorldMap: размещение места на телефоне', () => {
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(text))!;
  const start = () => {
    Object.assign(screen, { isMobile: true, isTouch: true });
    onCreate.mockClear();
    onUpdate.mockClear();
    mount('place');
    act(() => button('не размещен').click());
    act(() => button('Разместить').click());
    expect(host.textContent).toContain('чтобы разместить «Склеп»');
  };

  it('«Отмена» прекращает размещение и сама ничего не ставит на карту', () => {
    start();
    const cancel = button('Отмена');
    tap(cancel);
    act(() => cancel.click());
    expect(host.textContent).toContain('чтобы добавить локацию');
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  // Раньше в «Связи» и «Перемещении» касание ничего не делало, а в «Рельефе» ставило штамп вместо места.
  it.each([['connect', true], ['pan', true], ['stamp', true], ['stamp', false]] as const)('из режима %s (телефон: %s) включает «Место»', (mode, phone) => {
    Object.assign(screen, { isMobile: phone, isTouch: phone });
    onModeChange.mockClear();
    mount(mode);
    if (phone) act(() => button('не размещен').click());
    act(() => (phone ? button('Разместить') : host.querySelector<HTMLElement>('[aria-label^="Разместить на карте кликом"]')!).click());
    expect(onModeChange).toHaveBeenCalledWith('place');
    expect(host.textContent).toContain('чтобы разместить «Склеп»');
  });

  it('плашка только открывает список: касание не доходит до карты и не создаёт новое место', () => {
    Object.assign(screen, { isMobile: true, isTouch: true });
    onCreate.mockClear();
    // В jsdom холст нулевого размера, и любая точка вне карты: без размеров тест ничего бы не проверил.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1600, height: 900 } as DOMRect);
    mount('place');
    tap(host.querySelector('svg')!.parentElement!);
    expect(onCreate).toHaveBeenCalledTimes(1);
    tap(button('1 не размещена'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    rect.mockRestore();
  });

  it('смена режима тоже прекращает: иначе следующее касание переставило бы забытое место', () => {
    start();
    render('pan');
    render('place');
    expect(host.textContent).toContain('чтобы добавить локацию');
  });
});
