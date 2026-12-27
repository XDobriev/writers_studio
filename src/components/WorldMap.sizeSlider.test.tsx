// @vitest-environment jsdom
// Стрелки клавиатуры не присылают pointerup: размер места и рельефа менялся на экране, но не записывался.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';
import type { MapStamp } from '../lib/mapStamps';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

const place = { id: 'a', name: 'Маяк', type: 'city', x: 0.3, y: 0.5, role: '', description: '', size: 1 } as unknown as Location;
const hill = { id: 's1', type: 'mountain', x: 0.5, y: 0.5, size: 1 } as unknown as MapStamp;

let root: Root;
let host: HTMLDivElement;
const onUpdate = vi.fn(async () => true);
const onUpdateStamp = vi.fn();
const onDeleteStamp = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLElement.prototype.setPointerCapture = () => {};
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

function mount(mode: 'place' | 'stamp') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const noop = () => {};
  act(() => {
    root.render(createElement(WorldMap, {
      locations: [place], connections: [], bgUrl: null, mode, initialSelectedId: mode === 'place' ? 'a' : null,
      onUpdate, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
      onDeleteConnection: noop, onUpdateConnection: noop, stamps: [hill], onCreateStamp: noop, onUpdateStamp, onDeleteStamp,
    }));
  });
}

/** Один шаг ползунка так, как его присылает клавиатура: только изменение значения. */
function step(label: string, value: number) {
  const slider = host.querySelector<HTMLInputElement>(`input[aria-label^="${label}"]`)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, String(value));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function openStamp() {
  const stamp = host.querySelector('[data-stamp-id="s1"]')!;
  const canvas = stamp.closest('svg')!.parentElement!;
  const pointer = (type: string) => new MouseEvent(type, { bubbles: true, button: 0, clientX: 0, clientY: 0 });
  act(() => { stamp.dispatchEvent(pointer('pointerdown')); });
  act(() => { canvas.dispatchEvent(pointer('pointerup')); });
}
const wait = (ms = 600) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('WorldMap: размер стрелками клавиатуры', () => {
  it('размер места записывается один раз, последним значением', async () => {
    mount('place');
    step('Размер пина', 1.1);
    step('Размер пина', 1.3);
    await wait();
    expect(onUpdate.mock.calls).toEqual([['a', { size: 1.3 }]]);
  });

  it('размер рельефа записывается один раз, последним значением', async () => {
    mount('stamp');
    openStamp();
    step('Размер штампа', 1.1);
    step('Размер штампа', 1.4);
    await wait();
    expect(onUpdateStamp.mock.calls).toEqual([['s1', { size: 1.4 }]]);
  });

  it('окно рельефа закрыли сразу: размер записан без ожидания', async () => {
    mount('stamp');
    openStamp();
    step('Размер штампа', 1.4);
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]')!.click(); });
    expect(onUpdateStamp.mock.calls).toEqual([['s1', { size: 1.4 }]]);
  });

  it('сервер отказал: размер рельефа отправляется ещё раз', async () => {
    onUpdateStamp.mockResolvedValueOnce(false).mockResolvedValue(true);
    mount('stamp');
    openStamp();
    step('Размер штампа', 1.4);
    await wait(500 + 1_000 + 100);
    expect(onUpdateStamp.mock.calls).toEqual([['s1', { size: 1.4 }], ['s1', { size: 1.4 }]]);
  });

  it('рельеф удалили сразу: в удалённую запись ничего не пишем', async () => {
    mount('stamp');
    openStamp();
    step('Размер штампа', 1.4);
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Удалить')!.click(); });
    await wait();
    expect(onDeleteStamp).toHaveBeenCalledWith('s1');
    expect(onUpdateStamp).not.toHaveBeenCalled();
  });
});
