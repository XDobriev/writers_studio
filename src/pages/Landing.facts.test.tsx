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

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

let root: Root;
let host: HTMLDivElement;

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('FAQ лендинга', () => {
  it('говорит, кому ещё виден текст и сколько хранится история версий', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });

    const faq = host.querySelector('#faq')!.textContent!;
    // Ссылка для чтения и соавторы существуют: «доступ только у вас» без оговорки — неправда.
    expect(faq).toContain('пока вы сами не пригласите соавтора или не создадите ссылку для чтения');
    expect(faq).toContain('Ссылку можно отозвать');
    // Цифры — из триггера prune_chapter_versions; именованные версии создаются только на Pro.
    expect(faq).toContain('бесплатно хранятся 10 последних автокопий главы, на Pro — автокопии за 30 дней и именованные версии');
  });
});
