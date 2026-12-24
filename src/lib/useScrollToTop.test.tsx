// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { useScrollToTop } from './useScrollToTop';

let navigate: NavigateFunction;
let root: Root;
const scrollTo = vi.fn();
let run = 0; // места помнятся на всю вкладку: у каждого теста своя первая запись
const TOP = { top: 0, behavior: 'instant' };

function Probe() {
  navigate = useNavigate();
  useScrollToTop();
  return null;
}

beforeEach(() => {
  scrollTo.mockClear();
  vi.stubGlobal('scrollTo', scrollTo);
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(MemoryRouter, { initialEntries: [{ pathname: '/', key: `start-${++run}` }] }, createElement(Probe))); });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const go = (to: string | number) => act(async () => { await (typeof to === 'number' ? navigate(to) : navigate(to)); });

it('первое открытие страницы прокрутку не трогает: её восстанавливает браузер', () => {
  expect(scrollTo).not.toHaveBeenCalled();
});

it('переход по ссылке открывает новую страницу сверху', async () => {
  await go('/import-docx');
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith(TOP);
});

/** Читатель (или браузер) прокрутил страницу. */
const scroll = (y: number) => { vi.stubGlobal('scrollY', y); window.dispatchEvent(new Event('scroll')); };

it('«назад» и «вперёд» возвращают на место, где человек читал', async () => {
  scroll(3692);
  await go('/import-docx');
  scroll(900);
  scrollTo.mockClear();

  await go(-1);
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 3692, behavior: 'instant' });
  scrollTo.mockClear();

  await go(1);
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 900, behavior: 'instant' });
});

it('прокрутка от браузера сразу после «назад» не портит место уходящей страницы', async () => {
  scroll(3692);
  await go('/import-docx');
  scroll(900);
  // Браузер двигает страницу раньше, чем React её сменил.
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(document.documentElement.style.scrollBehavior).toBe('auto');
  scroll(375);
  await go(-1);
  expect(document.documentElement.style.scrollBehavior).toBe('');
  scrollTo.mockClear();

  await go(1);
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 900, behavior: 'instant' });
});

it('ссылка на раздел и смена параметров той же страницы не прокручивают наверх', async () => {
  await go('/?tab=signup');
  expect(scrollTo).not.toHaveBeenCalled();
  await go('/import-docx');
  scrollTo.mockClear();
  await go('/#pricing');
  expect(scrollTo).not.toHaveBeenCalled();
});
