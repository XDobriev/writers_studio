// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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
    expect(host.textContent).toContain('Одна книга бесплатно навсегда. Без карты.');
    expect(host.querySelector('.lnd-hero-grid .lnd-hero-frame')).not.toBeNull();
  });

  it('одна надпись на кнопке регистрации по всему лендингу', () => {
    expect(controls('Начать писать бесплатно')).toHaveLength(4); // шапка, первый экран, нижний блок, подвал
    expect(controls('Посмотреть редактор')).toHaveLength(1);
  });

  it('прежних текстов первого экрана нет', () => {
    for (const gone of ['Начать свою книгу', 'Студия для писателей', '4 режима письма']) {
      expect(host.textContent).not.toContain(gone);
    }
  });
});
