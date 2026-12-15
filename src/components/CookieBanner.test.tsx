// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

import { CookieBanner } from './CookieBanner';

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(MemoryRouter, null, createElement(CookieBanner)));
  });
  return host.querySelector('.cookie-banner') as HTMLElement;
}

async function scrollTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  await act(async () => {
    window.dispatchEvent(new Event('scroll'));
  });
}

it('на первом экране баннер без «--scrolled», после прокрутки получает его, наверху снова теряет', async () => {
  const banner = await mount();
  expect(banner.classList.contains('cookie-banner--scrolled')).toBe(false);

  await scrollTo(200);
  expect(banner.classList.contains('cookie-banner--scrolled')).toBe(true);

  await scrollTo(0);
  expect(banner.classList.contains('cookie-banner--scrolled')).toBe(false);
});

it('если страницу открыли уже прокрученной (возврат назад), баннер сразу полоса', async () => {
  Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
  const banner = await mount();
  expect(banner.classList.contains('cookie-banner--scrolled')).toBe(true);
});

it('после выбора баннер исчезает и прокрутку больше не слушает', async () => {
  const banner = await mount();
  const buttons = [...banner.querySelectorAll('button')];
  await act(async () => {
    buttons.find((b) => b.textContent === 'Отклонить')!.click();
  });
  expect(host!.querySelector('.cookie-banner')).toBeNull();
  await scrollTo(300);
  expect(host!.querySelector('.cookie-banner')).toBeNull();
});
