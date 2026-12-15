// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('../lib/profiles', () => ({ getLifetimeSlotsRemaining: () => Promise.resolve(10), getProfile: vi.fn() }));
vi.mock('../lib/checkout', () => ({
  checkCheckoutPlan: vi.fn(), startCheckout: vi.fn(), isRecurringPlan: () => false, PENDING_CONSENT_KEY: 'k',
}));

import { LandingPricing } from './LandingPricingSection';

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

it('кнопка бесплатного тарифа ведёт гостя на регистрацию, а не на вход', async () => {
  let url = '';
  function Probe() {
    const location = useLocation();
    url = location.pathname + location.search;
    return null;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(LandingPricing), createElement(Probe)));
  });

  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Начать писать бесплатно');
  await act(async () => { button!.click(); });

  expect(url).toBe('/login?tab=signup');
  act(() => root.unmount());
  host.remove();
});

it('плашка «Чаще выбирают» залита accent-deep: на чистом accent белый текст даёт 3.1:1 (аудит лендинга, F2)', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(LandingPricing)));
  });

  const tag = [...host.querySelectorAll('div')].find((d) => d.textContent === 'Чаще выбирают');
  expect(tag).toBeDefined();
  const style = tag!.getAttribute('style') ?? '';
  expect(style).toContain('var(--accent-deep)');
  expect(style).toContain('var(--on-accent)');
  act(() => root.unmount());
  host.remove();
});
