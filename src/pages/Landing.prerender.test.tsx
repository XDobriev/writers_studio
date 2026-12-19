// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('../components/LandingFeaturesSection', () => ({ LandingFeatures: () => null }));
vi.mock('../components/LandingProcessSection', () => ({ LandingProcess: () => null }));
vi.mock('../components/LandingPricingSection', () => ({ LandingPricing: () => null }));

import Landing from './Landing';
import { PageMotion } from '../components/PageMotion';
import { settlePrerender } from '../lib/prerendered';

// whileInView у секций ниже героя; в jsdom IntersectionObserver нет, а нас интересует только первый экран.
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

let root: Root;
let host: HTMLDivElement;

function heroOpacity() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(PageMotion, null, createElement(Landing))));
  });
  return (host.querySelector('h1') as HTMLElement).style.opacity;
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('герой лендинга и пререндер', () => {
  it('без пререндера заголовок входит с нуля, как раньше', () => {
    expect(heroOpacity()).toBe('0');
  });

  it('пререндер уже на экране: заголовок сразу виден, а не гаснет и проявляется заново', () => {
    const html = document.createElement('html');
    const prerendered = document.createElement('div');
    prerendered.innerHTML = '<h1>Пререндер</h1>';
    settlePrerender(prerendered, html);
    expect(heroOpacity()).toBe('1');
  });

  // Пререндер прокручивают до того, как страница готова: события scroll после монтирования не будет.
  it('страница смонтирована уже прокрученной: у шапки есть фон', () => {
    vi.stubGlobal('scrollY', 900);
    heroOpacity();
    expect((host.querySelector('header') as HTMLElement).style.background).toBe('var(--bg-deep)');
    vi.unstubAllGlobals();
  });
});
