// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { onCreate, onDeleteConnection, onDeleteConfirmed, data, screen } = vi.hoisted(() => ({
  screen: { isMobile: false, isNarrow: false },
  onCreate: vi.fn(),
  onDeleteConnection: vi.fn(async (_id: string) => {}),
  onDeleteConfirmed: vi.fn(async (_id: string) => {}),
  data: { stamps: [] as Record<string, unknown>[], locations: [] as Record<string, unknown>[], connections: [] as Record<string, unknown>[] },
}));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (message: string) => message }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => screen }));
vi.mock('../lib/queries', () => {
  const book = { id: 'b', user_id: 'u', title: 'Книга', map_bg_url: null, map_template: null };
  return {
    useBook: () => ({ data: book }),
    useTimelineEvents: () => ({ data: [] }),
    useLocations: () => ({ data: data.locations, error: null }),
    useConnections: () => ({ data: data.connections, error: null }),
    useStamps: () => ({ data: data.stamps }),
  };
});
vi.mock('../lib/useLocationChapters', () => ({ useLocationChapters: () => ({ byLocation: new Map(), isPending: false }) }));
vi.mock('../lib/useMapMutations', () => ({ useMapMutations: () => ({ onCreate, onDeleteConnection, onDeleteConfirmed }) }));
vi.mock('../components/Chrome', () => ({
  WithMode: (p: { children: ReactNode }) => createElement('div', null, p.children),
  Sidebar: () => null,
}));
vi.mock('../components/MapStyleModal', () => ({ MapStyleModal: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));

import MapScreen from './Map';

let root: Root;
let host: HTMLDivElement;

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLElement.prototype.setPointerCapture = () => {};
  // В jsdom размеров нет: без них масштаб холста нулевой и клик не переводится в доли.
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1600, height: 900 }) as DOMRect;
});
const render = () => act(() => {
  root.render(createElement(MemoryRouter, { initialEntries: ['/books/b/map'] },
    createElement(Routes, null, createElement(Route, { path: '/books/:id/map', element: createElement(MapScreen) }))));
});
function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render();
}
const unmount = () => { act(() => root.unmount()); host.remove(); };
beforeEach(() => { onCreate.mockClear(); onDeleteConnection.mockReset().mockResolvedValue(undefined); Object.assign(data, { stamps: [], locations: [], connections: [] }); mount(); });
afterEach(unmount);

function parts() {
  const title = [...host.querySelectorAll('div')].find((el) => el.textContent === 'Карта мира ждёт')!;
  const card = title.parentElement!;
  const layer = card.parentElement!;
  const canvas = layer.parentElement!;
  return { card, layer, canvas };
}

function press(el: Element) {
  act(() => {
    for (const type of ['pointerdown', 'pointerup']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 800, clientY: 450 }));
    }
  });
}

describe('Пустая карта мира', () => {
  it('в режиме рельефа карточка не закрывает середину холста', () => {
    const stampMode = [...host.querySelectorAll('button')]
      .find((b) => `${b.textContent} ${b.title} ${b.getAttribute('aria-label')}`.includes('Рельеф'))!;

    act(() => { stampMode.click(); });

    expect(host.textContent).not.toContain('Карта мира ждёт');
  });

  it('карта со штампами уже не пустая: карточки нет', () => {
    unmount();
    data.stamps = [{ id: 's1', type: 'mountain', x: 0.5, y: 0.5, size: 1 }];
    mount();

    expect(host.textContent).not.toContain('Карта мира ждёт');
  });

  it('подсказка центрируется по холсту, а не по холсту вместе со списком локаций', () => {
    const { canvas } = parts();

    expect(canvas.querySelector(':scope > svg')).not.toBeNull();
    expect(canvas.textContent).not.toContain('Локаций пока нет');
  });

  it('фон карточки — токен темы, а не затемнённый --bg-void (в светлой теме контраст текста был ниже 4,5:1)', () => {
    expect(parts().card.style.background).toBe('var(--bg)');
  });

  it('нажатие на карточку не создаёт локацию, нажатие мимо неё — создаёт', () => {
    const { card, layer, canvas } = parts();

    press(card);
    expect(onCreate).not.toHaveBeenCalled();

    // Слой пропускает клики к холсту: тот сам переводит точку клика в доли 0–1.
    expect(layer.style.pointerEvents).toBe('none');
    expect(card.style.pointerEvents).toBe('auto');
    press(canvas.querySelector(':scope > svg')!);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});

describe('Удаление связи на карте', () => {
  const dialog = () => document.querySelector('[role="alertdialog"]');
  const inDialog = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const name = () => host.querySelector<HTMLInputElement>('input[aria-label="Название связи"]');

  beforeEach(() => {
    unmount();
    data.locations = [0.2, 0.8].map((x, i) => ({ id: `l${i}`, name: `Место ${i}`, type: 'city', x, y: 0.5, role: '', description: '', size: 1 }));
    data.connections = [{ id: 'c1', from_id: 'l0', to_id: 'l1', label: 'Старый тракт', style: 'road' }];
    mount();
    const line = host.querySelector('[data-conn-id="c1"] path')!;
    act(() => { line.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })); });
    act(() => { line.closest('svg')!.parentElement!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 })); });
    act(() => { host.querySelector<HTMLElement>('[aria-label="Удалить связь"]')!.click(); });
  });

  it('сначала спрашивает и называет связь: значок рядом с полями легко принять за «закрыть»', async () => {
    expect(onDeleteConnection).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('Удалить связь «Старый тракт»?');
    await act(async () => { inDialog('Удалить').click(); });
    expect(onDeleteConnection).toHaveBeenCalledWith('c1');
  });

  it.each(['Отмена', 'Escape'])('%s: связь на месте, её окошко открыто', (way) => {
    act(() => {
      if (way === 'Отмена') inDialog('Отмена').click();
      else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onDeleteConnection).not.toHaveBeenCalled();
    expect(name()?.value).toBe('Старый тракт');
  });

  it('сбой виден в окне, и удаление можно повторить', async () => {
    onDeleteConnection.mockRejectedValueOnce(new Error('сервер не ответил'));
    await act(async () => { inDialog('Удалить').click(); });
    expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => { inDialog('Удалить').click(); });
    expect(onDeleteConnection).toHaveBeenCalledTimes(2);
  });
});

it('новое место сразу открыто для правки', async () => {
  onCreate.mockImplementationOnce(async () => {
    const created = { id: 'n1', name: 'Новая локация', type: 'city', x: 0.5, y: 0.5, role: '', description: '', size: 1 };
    data.locations = [created];
    return created;
  });
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="Добавить локацию в центре карты"]')!.click(); });
  render(); // список мест перечитан
  const name = host.querySelector('input[aria-label="Название локации"]');
  expect(name).not.toBeNull();
  expect(document.activeElement).toBe(name);
});

it('удаление места: вопрос называет место', async () => {
  unmount();
  data.locations = ['Переправа', 'Город'].map((name, i) => ({ id: `l${i}`, name, type: 'city', x: 0.2 + i / 2, y: 0.5, role: '', description: '', size: 1 }));
  mount();
  act(() => { host.querySelector<HTMLElement>('[data-focus-id="l1"]')!.click(); });
  act(() => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!.click(); });
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain('Удалить локацию «Город»?');
  await act(async () => { [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!.click(); });
  expect(onDeleteConfirmed).toHaveBeenCalledWith('l1');
});

describe('Шапка карты на телефоне', () => {
  afterEach(() => { Object.assign(screen, { isMobile: false, isNarrow: false }); });

  // Длинное название книги выталкивало за край «Рельеф», «Стиль карты» и «Скачать PNG».
  it('не показывает название книги, а имя раздела на узком экране оставляет программам чтения', () => {
    unmount();
    Object.assign(screen, { isMobile: true, isNarrow: true });
    mount();
    const bar = host.querySelector('.tb')!;
    expect(bar.textContent).not.toContain('Книга');
    expect(bar.querySelector('.sr-only')?.textContent).toBe('Карта мира');
  });
});
