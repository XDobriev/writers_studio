// @vitest-environment jsdom
// Событие удалили: фокус остаётся в хронологии, а не пропадает вместе с карточкой.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

const store = vi.hoisted(() => ({ events: [] as { id: string; title: string }[], notify: () => {}, isMobile: false }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b1', user_id: 'me', title: 'Книга' } }),
  useChapters: () => ({ data: [] }),
  useAllCharacters: () => ({ data: [] }),
  useLocations: () => ({ data: [] }),
  useTimelineEvents: () => ({
    data: useSyncExternalStore((cb) => { store.notify = cb; return () => {}; }, () => store.events),
    error: null,
  }),
  useProfile: () => ({ data: { user_id: 'me', plan: 'lifetime', plan_expires_at: null } }),
  useBookOwnerIsPaid: () => ({ data: true }),
}));
vi.mock('../lib/useTimelineMutations', () => ({
  useTimelineMutations: () => ({
    createEvent: vi.fn(), updateEvent: vi.fn(), reorderEvents: vi.fn(),
    removeEvent: async (id: string) => { store.events = store.events.filter((e) => e.id !== id); store.notify(); },
  }),
}));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: store.isMobile }) }));
vi.mock('../components/Chrome', () => ({ Sidebar: () => null, WithMode: ({ children }: { children: ReactNode }) => children }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/UpgradePrompt', () => ({ UpgradePrompt: () => null }));

import Timeline from './Timeline';

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  store.events = ['Пожар', 'Шторм', 'Письмо'].map((title, position) => ({
    id: `e${position}`, book_id: 'b1', title, position, type: 'plot', era: '', description: '', chapter_id: null,
  }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = (isMobile: boolean, query = '') => {
  store.isMobile = isMobile;
  act(() => root.render(
    <MemoryRouter initialEntries={[`/books/b1/timeline${query}`]}>
      <Routes><Route path="/books/:id/timeline" element={<Timeline />} /></Routes>
    </MemoryRouter>,
  ));
};
const click = async (el: HTMLElement) => {
  await act(async () => { el.focus(); el.click(); await new Promise((r) => setTimeout(r, 30)); });
};
const confirm = () => click([...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Удалить')!);
const trash = () => [...host.querySelectorAll<HTMLElement>('[aria-label="Удалить событие"]')];

it('список: фокус на соседнем событии, после последнего — на «Событие»', async () => {
  mount(false);
  await click(trash()[1]);
  await confirm();
  expect(store.events.map((e) => e.title)).toEqual(['Пожар', 'Письмо']);
  expect(trash().indexOf(document.activeElement as HTMLElement)).toBe(1);
  await click(trash()[1]);
  await confirm();
  expect(trash().indexOf(document.activeElement as HTMLElement)).toBe(0);
  await click(trash()[0]);
  await confirm();
  expect(document.activeElement?.textContent?.trim()).toBe('Событие');
});

it('телефон: после удаления из деталей фокус на соседней карточке', async () => {
  mount(true);
  await click(host.querySelector<HTMLElement>('.tl-summary')!);
  await click(trash()[0]);
  await confirm();
  expect(document.activeElement?.className).toBe('tl-summary');
  expect(document.activeElement?.textContent).toContain('Шторм');
});

it('вопрос называет событие, а без названия — начало описания', async () => {
  Object.assign(store.events[1], { title: ' ', description: 'Ветер сорвал крышу.' });
  Object.assign(store.events[2], { title: '' });
  mount(false);
  const question = () => document.querySelector('[role="alertdialog"] .dialog__message')?.textContent;
  await click(trash()[0]);
  expect(question()).toBe('Удалить событие «Пожар»?\nЭто действие нельзя отменить.');
  await click([...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Отмена')!);
  await click(trash()[1]);
  expect(question()).toContain('Удалить событие «Ветер сорвал крышу.»?');
  await click([...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Отмена')!);
  await click(trash()[2]);
  expect(question()).toContain('Удалить событие?');
  expect(store.events).toHaveLength(3);
});

it.each([false, true])('описание события видно целиком, а не две строки (телефон: %s)', async (isMobile) => {
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
    .mockImplementation(function (this: HTMLElement) { return this instanceof HTMLTextAreaElement ? this.value.length : 0; });
  Object.assign(store.events[0], { description: 'а'.repeat(161) });
  mount(isMobile);
  if (isMobile) await click(host.querySelector<HTMLElement>('.tl-summary')!);
  expect(host.querySelector<HTMLElement>('.tl-event-desc')!.style.height).toBe('161px');
  height.mockRestore();
});

it('пустой слой: после «Сбросить фильтр» фокус на «все»', async () => {
  mount(false);
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  await click(button('мир'));
  expect(trash()).toHaveLength(0);
  await click(button('Сбросить фильтр'));
  expect(trash()).toHaveLength(3);
  expect(document.activeElement).toBe(button('все'));
});

it('вопрос называет событие так, как оно набрано на экране, а не как записано (B-73)', async () => {
  mount(false);
  const title = host.querySelector<HTMLInputElement>('[aria-label="Название события"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Пожар в порту');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(trash()[0]);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Удалить событие «Пожар в порту»?');
});

it('ссылка из карточки героя или места открывает событие, а на удалённое — просто хронологию', () => {
  mount(false, '?event=e1');
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] [aria-label="Название события"]')?.value).toBe('Шторм');
  act(() => root.unmount());
  root = createRoot(host);
  mount(false, '?event=gone');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(trash()).toHaveLength(3);
});

it('переход к событию из поиска, когда хронология уже открыта: другое событие и снова то же после закрытия (F-33)', () => {
  let go!: ReturnType<typeof useNavigate>;
  const Probe = () => { go = useNavigate(); return null; };
  act(() => root.render(
    <MemoryRouter initialEntries={['/books/b1/timeline']}>
      <Probe />
      <Routes><Route path="/books/:id/timeline" element={<Timeline />} /></Routes>
    </MemoryRouter>,
  ));
  const shown = () => document.querySelector<HTMLInputElement>('[role="dialog"] [aria-label="Название события"]')?.value;
  const find = (id: string) => act(() => go(`/books/b1/timeline?event=${id}`, { replace: true }));
  expect(shown()).toBeUndefined();
  find('e1');
  expect(shown()).toBe('Шторм');
  find('e2');
  expect(shown()).toBe('Письмо');
  act(() => document.querySelector<HTMLElement>('[aria-label="Закрыть панель"]')!.click());
  expect(shown()).toBeUndefined();
  find('e2');
  expect(shown()).toBe('Письмо');
});
