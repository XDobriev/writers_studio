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

function Probe() {
  navigate = useNavigate();
  useScrollToTop();
  return null;
}

beforeEach(() => {
  scrollTo.mockClear();
  vi.stubGlobal('scrollTo', scrollTo);
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(MemoryRouter, { initialEntries: ['/'] }, createElement(Probe))); });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const go = (to: string | number) => act(async () => { await (typeof to === 'number' ? navigate(to) : navigate(to)); });

it('первое открытие страницы прокрутку не трогает: её восстанавливает браузер', () => {
  expect(scrollTo).not.toHaveBeenCalled();
});

it('переход по ссылке открывает новую страницу сверху', async () => {
  await go('/import-docx');
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
});

it('«назад» оставляет место, где человек читал', async () => {
  await go('/import-docx');
  scrollTo.mockClear();
  await go(-1);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('ссылка на раздел и смена параметров той же страницы не прокручивают наверх', async () => {
  await go('/?tab=signup');
  expect(scrollTo).not.toHaveBeenCalled();
  await go('/import-docx');
  scrollTo.mockClear();
  await go('/#pricing');
  expect(scrollTo).not.toHaveBeenCalled();
});
