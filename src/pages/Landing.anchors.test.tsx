// @vitest-environment jsdom
// Переход по якорю с отложенными секциями промахивался: их высоты браузер только оценивает.
// Отложенная отрисовка снимается раньше, чем браузер считает, куда прокрутить.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('../components/LandingFeaturesSection', () => ({ LandingFeatures: () => null }));
vi.mock('../components/LandingProcessSection', () => ({ LandingProcess: () => null }));
vi.mock('../components/LandingPricingSection', () => ({ LandingPricing: () => null }));

import Landing from './Landing';
import { useScrollToTop } from '../lib/useScrollToTop';

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const deferred = () => host.querySelectorAll('.lnd-defer').length;

/** Щёлкает по ссылке и сообщает, сколько секций ещё отложено в момент, когда браузер начнёт переход. */
function deferredAtNavigation(link: Element): number {
  let count = -1;
  const probe = (event: Event) => { count = deferred(); event.preventDefault(); };
  document.addEventListener('click', probe);
  act(() => { (link as HTMLElement).click(); });
  document.removeEventListener('click', probe);
  return count;
}

describe('якоря лендинга', () => {
  it('ссылка на раздел снимает отложенную отрисовку до перехода', () => {
    expect(deferred()).toBeGreaterThan(0);
    expect(deferredAtNavigation(host.querySelector('a[href="#faq"]')!)).toBe(0);
  });

  // Адресная строка и «назад» щелчка не дают: прокрутить надо заново, уже по настоящим высотам.
  it('смена якоря без щелчка снимает отложенную отрисовку и прокручивает к разделу', () => {
    const scrolled: [string, number][] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push([this.id, deferred()]); };

    act(() => {
      window.location.hash = 'faq';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    window.location.hash = '';

    expect(scrolled.at(-1)).toEqual(['faq', 0]);
  });

  it('прочие щелчки отложенную отрисовку не трогают', () => {
    const before = deferred();
    expect(deferredAtNavigation(host.querySelector('h1')!)).toBe(before);
  });

  it('«назад» на лендинг: высоты настоящие, к якорю из адреса не уводит', async () => {
    await new Promise((resolve) => { setTimeout(resolve); }); // hashchange прошлого теста
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
    vi.stubGlobal('scrollTo', () => {});
    let navigate!: NavigateFunction;
    const App = () => {
      navigate = useNavigate();
      useScrollToTop();
      return useLocation().pathname === '/' ? createElement(Landing) : null;
    };
    act(() => { root.render(createElement(MemoryRouter, { key: 'app' }, createElement(App))); });
    expect(deferred()).toBeGreaterThan(0);
    vi.stubGlobal('scrollY', 5000);
    window.dispatchEvent(new Event('scroll'));
    await act(async () => { await navigate('/changelog'); });

    window.history.replaceState(null, '', '#faq');
    await act(async () => { await navigate(-1); });
    await act(async () => { await new Promise(requestAnimationFrame); });
    window.history.replaceState(null, '', '/');

    expect(deferred()).toBe(0);
    expect(scrolled).toEqual([]);
    vi.unstubAllGlobals();
  });
});
