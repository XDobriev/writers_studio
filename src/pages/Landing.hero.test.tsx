// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const trackGoal = vi.fn();
vi.mock('../lib/analytics', () => ({ trackGoal: (name: string) => trackGoal(name) }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('../components/LandingFeaturesSection', () => ({ LandingFeatures: () => null }));
vi.mock('../components/LandingProcessSection', () => ({ LandingProcess: () => null }));
vi.mock('../components/LandingPricingSection', () => ({ LandingPricing: () => null }));

import Landing from './Landing';

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  trackGoal.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });
});

afterEach(() => { act(() => root.unmount()); host.remove(); });

const controls = (label: string) =>
  [...host.querySelectorAll('a, button')].filter((el) => el.textContent?.trim() === label);

describe('первый экран лендинга', () => {
  it('говорит, что это за продукт', () => {
    expect(host.querySelector('h1')!.textContent).toBe('Редактор для тех, кто пишет книги');
    // Перед тире стоит неразрывный пробел.
    expect(host.textContent!.replace(/\u00a0/g, ' ')).toContain('Главы, персонажи, хронология и карта мира — рядом с рукописью. Пишете вы, не нейросеть.');
    // «Карта» в соседней строке — карта мира, поэтому про оплату сказано прямо.
    expect(host.textContent).toContain('Одна книга бесплатно навсегда. Без банковской карты.');
    expect(host.textContent).not.toContain('Без карты.');
    expect(host.querySelector('.lnd-hero-grid .lnd-hero-frame')).not.toBeNull();
  });

  it('одна надпись на кнопке регистрации по всему лендингу', () => {
    expect(controls('Начать писать бесплатно')).toHaveLength(4); // шапка, первый экран, нижний блок, подвал
    expect(controls('Посмотреть редактор')).toHaveLength(2); // первый экран и нижний блок
  });

  it('кнопки первого экрана — ссылки: работают и по пререндеру, пока React не загрузился (G-16)', () => {
    const [, hero, final] = controls('Начать писать бесплатно');
    const [heroDemo] = controls('Посмотреть редактор');
    expect([hero, final, heroDemo].map((el) => `${el.tagName} ${el.getAttribute('href')}`))
      .toEqual(['A /login?tab=signup', 'A /login?tab=signup', 'A /demo']);
  });

  it('в нижнем блоке второй путь — демо, а не вход: тот, кто не зарегистрировался, входить не может', () => {
    const [, final] = controls('Посмотреть редактор');
    expect(final.tagName).toBe('A');
    expect(final.getAttribute('href')).toBe('/demo');
    const section = final.closest('section')!;
    expect(controls('Войти').some((el) => section.contains(el))).toBe(false);
  });

  it('кнопки лендинга сообщают Метрике, откуда нажали', () => {
    const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    const [nav, hero, final] = controls('Начать писать бесплатно');
    const [heroDemo, finalDemo] = controls('Посмотреть редактор');
    click(nav);
    click(hero);
    click(heroDemo);
    click(final);
    click(finalDemo);
    expect(trackGoal.mock.calls.map(([name]) => name)).toEqual([
      'cta_signup_nav', 'cta_signup_hero', 'cta_demo_hero', 'cta_signup_final', 'cta_demo_final',
    ]);
  });

  it('прежних текстов первого экрана нет', () => {
    for (const gone of ['Начать свою книгу', 'Студия для писателей', '4 режима письма']) {
      expect(host.textContent).not.toContain(gone);
    }
  });
});

// На телефоне кнопка в шапке скрыта стилями, пока такая же есть под заголовком (D-19).
describe('шапка лендинга после первого экрана', () => {
  const scrollTo = (y: number) => act(() => {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
    window.dispatchEvent(new Event('scroll'));
  });
  const past = () => host.querySelector('.lnd-header')!.classList.contains('lnd-header--past');

  afterEach(() => scrollTo(0));

  it('отмечает прокрутку первого экрана и снимает отметку при возврате', () => {
    expect(past()).toBe(false);
    scrollTo(window.innerHeight);
    expect(past()).toBe(false);
    scrollTo(window.innerHeight + 1);
    expect(past()).toBe(true);
    scrollTo(0);
    expect(past()).toBe(false);
  });
});
