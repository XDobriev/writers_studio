// @vitest-environment jsdom
// «Удалить» закрывало карточку места ещё до вопроса: после «Отмены» место приходилось искать заново.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

const screen = vi.hoisted(() => ({ isMobile: false }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => screen }));

const place = { id: 'a', name: 'Маяк', type: 'city', x: 0.3, y: 0.5, role: '', description: '', size: 1 } as unknown as Location;
let root: Root;
let host: HTMLDivElement;
afterEach(() => { act(() => root.unmount()); host.remove(); });

function mount(isMobile: boolean) {
  screen.isMobile = isMobile;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const noop = () => {};
  const onDelete = vi.fn();
  const render = (locations: Location[]) => act(() => root.render(createElement(WorldMap, {
    locations, connections: [], bgUrl: null, mode: 'place', initialSelectedId: 'a',
    onUpdate: noop, onCreate: noop, onDelete, onCreateConnection: async () => undefined,
    onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
  })));
  const pressDelete = () => act(() => [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Удалить')!.click());
  return { render, onDelete, pressDelete };
}

it.each([['компьютер', false], ['телефон', true]])('%s: карточка места открыта, пока место не удалено', (_, isMobile) => {
  const { render, onDelete, pressDelete } = mount(isMobile);
  const name = () => host.querySelector('input[aria-label="Название локации"]');

  render([place]);
  pressDelete();
  expect(onDelete).toHaveBeenCalledWith('a');
  expect(name()).not.toBeNull();

  render([]);
  expect(name()).toBeNull();
});

it.each([
  ['на соседнее место в списке', [{ ...place, id: 'b', name: 'Порт' }], 'Порт'],
  ['на «Разместить» у неразмещённого', [{ ...place, id: 'b', name: 'Порт', x: null, y: null }], 'Разместить на карте кликом: Порт'],
  ['на «+», если мест не осталось', [], 'Добавить локацию в центре карты'],
])('после удаления места фокус встаёт %s, а не в начало страницы', (_, rest, focused) => {
  const { render, pressDelete } = mount(false);
  render([...rest, place]);
  pressDelete();
  render(rest);
  const active = document.activeElement!;
  expect(active.tagName).toBe('BUTTON');
  expect(active.getAttribute('aria-label') ?? active.querySelector('.map-loclist__name')?.textContent).toBe(focused);
});
