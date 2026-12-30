// @vitest-environment jsdom
// Новое место появлялось безымянной «Новой локацией»: его приходилось искать на карте, открывать и стирать имя.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WorldMap } from './WorldMap';
import type { Location } from '../lib/locations';

const screen = vi.hoisted(() => ({ isMobile: false }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => screen }));

const place = (id: string, name = 'Новая локация') => ({ id, name, type: 'city', x: 0.5, y: 0.5, role: '', description: '', size: 1 }) as unknown as Location;
let root: Root;
let host: HTMLDivElement;
/** Ответы сервера на создание, по порядку. */
let answers: ((row: Location | undefined) => Promise<void>)[];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  answers = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

function mount(isMobile = false) {
  screen.isMobile = isMobile;
  const noop = () => {};
  function Page() {
    const [locations, setLocations] = useState([place('a', 'Маяк')]);
    return <WorldMap
      locations={locations} connections={[]} bgUrl={null} mode="place" stamps={[]}
      onCreate={() => new Promise((resolve) => {
        answers.push((row) => act(async () => { if (row) setLocations((prev) => [...prev, row]); resolve(row); }));
      })}
      onUpdate={noop} onDelete={noop} onCreateConnection={async () => undefined} onDeleteConnection={noop}
      onUpdateConnection={noop} onCreateStamp={noop} onUpdateStamp={noop} onDeleteStamp={noop}
    />;
  }
  act(() => root.render(<Page />));
}
const name = () => host.querySelector<HTMLInputElement>('input[aria-label="Название локации"]');
const add = () => act(() => host.querySelector<HTMLElement>('[aria-label="Добавить локацию в центре карты"]')!.click());
const selected = () => name()!.value.slice(name()!.selectionStart!, name()!.selectionEnd!);

it('карточка открывается с выделенным названием: имя можно сразу печатать', async () => {
  mount();
  add();
  expect(name()).toBeNull();
  await answers[0](place('b'));
  expect(document.activeElement).toBe(name());
  expect(selected()).toBe('Новая локация');
});

it('добавили два подряд: открывается последнее', async () => {
  mount();
  add();
  add();
  await answers[0](place('b', 'Первое'));
  expect(name()).toBeNull();
  await answers[1](place('c', 'Второе'));
  expect(name()!.value).toBe('Второе');
});

it('пока место создавалось, автор открыл другое: карточка не подменяется', async () => {
  mount();
  add();
  act(() => host.querySelector<HTMLElement>('[data-loc-list-id="a"]')!.click());
  expect(name()!.value).toBe('Маяк');
  await answers[0](place('b'));
  expect(name()!.value).toBe('Маяк');
});

it('место добавили из списка при открытой карточке: открывается новое', async () => {
  mount();
  act(() => host.querySelector<HTMLElement>('[data-loc-list-id="a"]')!.click());
  add();
  await answers[0](place('b'));
  expect(name()!.value).toBe('Новая локация');
  expect(selected()).toBe('Новая локация');
});

it.each([
  ['связь удалили из её же карточки', { connection: true }],
  ['выбранного места нет на карте', { unplaced: true }],
])('%s: закрывать нечего, место ставится с первого щелчка', (_, { connection, unplaced }: { connection?: boolean; unplaced?: boolean }) => {
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1600, height: 900 } as DOMRect);
  HTMLElement.prototype.setPointerCapture ??= () => {};
  const noop = () => {};
  const onCreate = vi.fn();
  screen.isMobile = false;
  const show = (connected: boolean) => act(() => root.render(<WorldMap
    locations={[{ ...place('a', 'Маяк'), x: 0.1 }, { ...place('b', 'Порт'), x: 0.9 }, { ...place('c', 'Рынок'), x: null, y: null }] as Location[]}
    connections={connected ? [{ id: 'c1', from_id: 'a', to_id: 'b', label: '', style: 'road' } as never] : []}
    initialSelectedId={unplaced ? 'c' : null} bgUrl={null} mode="place" stamps={[]}
    onCreate={onCreate} onUpdate={noop} onDelete={noop} onCreateConnection={async () => undefined} onDeleteConnection={noop}
    onUpdateConnection={noop} onCreateStamp={noop} onUpdateStamp={noop} onDeleteStamp={noop}
  />));
  show(!!connection);
  const canvas = host.querySelector('svg')!.parentElement!;
  const fire = (target: Element, type: string) => act(() => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 800, clientY: 450 })); });
  if (connection) {
    fire(host.querySelector('[data-conn-id="c1"]')!, 'pointerdown');
    fire(canvas, 'pointerup');
    show(false);
  }
  fire(canvas, 'pointerdown');
  fire(canvas, 'pointerup');
  expect(onCreate).toHaveBeenCalledTimes(1);
  rect.mockRestore();
});

it('место сняли с карты: фокус у его строки, даже когда она переехала в «Не размещены» не сразу', async () => {
  screen.isMobile = false;
  const noop = () => {};
  let apply = noop;
  function Page() {
    const [locations, setLocations] = useState([place('a', 'Маяк'), place('b', 'Порт')]);
    return <WorldMap
      locations={locations} connections={[]} bgUrl={null} mode="place" stamps={[]}
      onUpdate={(id, patch) => { apply = () => setLocations((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } as Location : l))); }}
      onCreate={noop} onDelete={noop} onCreateConnection={async () => undefined} onDeleteConnection={noop}
      onUpdateConnection={noop} onCreateStamp={noop} onUpdateStamp={noop} onDeleteStamp={noop}
    />;
  }
  act(() => root.render(<Page />));
  act(() => host.querySelector<HTMLElement>('[data-loc-list-id="a"]')!.click());
  const off = [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Снять с карты')!;
  act(() => { off.focus(); off.click(); });
  expect((document.activeElement as HTMLElement).dataset.locListId).toBe('a');
  act(() => apply());
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Разместить на карте кликом: Маяк');
});

it('повтор того же щелчка отброшен: первое место всё равно открывается', async () => {
  mount();
  add();
  add();
  await answers[1](undefined);
  await answers[0](place('b'));
  expect(name()!.value).toBe('Новая локация');
});

it('щелчок мимо открытой карточки закрывает её и не создаёт ещё одно место', () => {
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1600, height: 900 } as DOMRect);
  mount();
  const canvas = host.querySelector('svg')!.parentElement!;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  const click = () => { for (const type of ['pointerdown', 'pointerup']) act(() => { canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 800, clientY: 450 })); }); };
  act(() => host.querySelector<HTMLElement>('[data-loc-list-id="a"]')!.click());
  expect(name()).not.toBeNull();
  click();
  expect(name()).toBeNull();
  expect(answers).toHaveLength(0);
  click();
  expect(answers).toHaveLength(1);
  rect.mockRestore();
});

it.each([
  ['открыто окошко рельефа: щелчок только закрывает его', true, 0],
  ['карточка места осталась в режиме «Место» и не видна: рельеф ставится с первого щелчка', false, 1],
])('рельеф, %s', (_, openStamp, created) => {
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1600, height: 900 } as DOMRect);
  HTMLElement.prototype.setPointerCapture ??= () => {};
  const noop = () => {};
  const onCreateStamp = vi.fn();
  const show = (mode: 'place' | 'stamp') => act(() => root.render(<WorldMap
    locations={[place('a', 'Маяк')]} connections={[]} bgUrl={null} mode={mode} initialSelectedId="a"
    stamps={[{ id: 's1', type: 'mountain', x: 0.2, y: 0.2, size: 1 } as never]}
    onCreate={noop} onUpdate={noop} onDelete={noop} onCreateConnection={async () => undefined} onDeleteConnection={noop}
    onUpdateConnection={noop} onCreateStamp={onCreateStamp} onUpdateStamp={noop} onDeleteStamp={noop}
  />));
  screen.isMobile = false;
  show('place');
  show('stamp');
  const canvas = host.querySelector('svg')!.parentElement!;
  const click = (down: Element) => {
    act(() => { down.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 800, clientY: 450 })); });
    act(() => { canvas.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 800, clientY: 450 })); });
  };
  const popup = () => host.querySelector('input[aria-label^="Размер штампа"]');
  if (openStamp) { click(host.querySelector('[data-stamp-id="s1"]')!); expect(popup()).not.toBeNull(); }
  click(canvas);
  expect(popup()).toBeNull();
  expect(onCreateStamp).toHaveBeenCalledTimes(created);
  click(canvas);
  expect(onCreateStamp).toHaveBeenCalledTimes(created + 1);
  rect.mockRestore();
});

it('место не создалось: карточки нет', async () => {
  mount();
  add();
  await answers[0](undefined);
  expect(name()).toBeNull();
});

it('второе касание двойного не забирает курсор из названия нового места (B-72)', async () => {
  mount();
  add();
  await answers[0](place('b'));
  const canvas = host.querySelector('svg[viewBox="0 0 1600 900"]')!.parentElement!;
  const touchEnd = () => act(() => { canvas.dispatchEvent(new Event('touchend', { bubbles: true, cancelable: true })); });
  touchEnd();
  expect(document.activeElement).toBe(name());
  const now = Date.now();
  const later = vi.spyOn(Date, 'now').mockReturnValue(now + 1000);
  touchEnd(); // позже касание карты, как и раньше, убирает клавиатуру
  expect(document.activeElement).not.toBe(name());
  later.mockRestore();
});

it('карточку закрыли, фокус в ней пропал: он на карте, а не в начале страницы (B-70)', () => {
  mount(true);
  const canvas = host.querySelector<HTMLElement>('svg[viewBox="0 0 1600 900"]')!.parentElement!;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  const pin = host.querySelector('[data-loc-id="a"]')!;
  for (const type of ['pointerdown', 'pointerup']) act(() => { (type === 'pointerdown' ? pin : canvas).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })); });
  const close = host.querySelector<HTMLButtonElement>('[aria-label="Закрыть"]')!;
  act(() => { close.focus(); close.click(); });
  expect(name()).toBeNull();
  expect(document.activeElement).toBe(canvas);
});
