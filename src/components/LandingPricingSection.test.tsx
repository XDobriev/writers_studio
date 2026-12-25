// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';

let slots: number | null = 10;
let recurring = false;
const trackGoal = vi.fn();
const startCheckout = vi.fn();

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('../lib/analytics', () => ({ trackGoal: (name: string) => trackGoal(name) }));
vi.mock('../lib/profiles', () => ({ getLifetimeSlotsRemaining: () => Promise.resolve(slots), getProfile: vi.fn() }));
vi.mock('../lib/checkout', () => ({
  checkCheckoutPlan: vi.fn(), startCheckout: (...args: unknown[]) => startCheckout(...args),
  isRecurringPlan: () => recurring, PENDING_CONSENT_KEY: 'k',
}));

import { LandingPricing } from './LandingPricingSection';

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

let url = '';
function Probe() {
  const location = useLocation();
  url = location.pathname + location.search;
  return null;
}

let host: HTMLDivElement;
let root: Root;

async function renderPricing() {
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(LandingPricing), createElement(Probe)));
  });
}

const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;

beforeEach(() => {
  slots = 10;
  recurring = false;
  trackGoal.mockClear();
  startCheckout.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('тарифы лендинга', () => {
  it('кнопка бесплатного тарифа ведёт гостя на регистрацию, а не на вход', async () => {
    await renderPricing();
    await act(async () => { button('Начать писать бесплатно').click(); });

    expect(url).toBe('/login?tab=signup');
    expect(trackGoal).toHaveBeenCalledWith('cta_pricing_free');
  });

  it('ярлык Pro не выдаёт выдуманную статистику и залит accent-deep (на чистом accent белый текст даёт 3.1:1)', async () => {
    await renderPricing();

    expect(host.textContent).not.toContain('Чаще выбирают');
    const tag = [...host.querySelectorAll('div')].find((d) => d.textContent === 'Для большой книги');
    expect(tag).toBeDefined();
    const style = tag!.getAttribute('style') ?? '';
    expect(style).toContain('var(--accent-deep)');
    expect(style).toContain('var(--on-accent)');
  });

  it('Pro без согласия не молчит: кнопка активна, нажатие подсвечивает согласие и объясняет причину', async () => {
    recurring = true;
    await renderPricing();
    const pro = button('Перейти на Pro');
    expect(pro.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')).toBeNull();

    await act(async () => { pro.click(); });

    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('согласие на автоматические списания');
    expect(document.activeElement).toBe(checkbox);
    expect(url).toBe('/'); // остались на странице: переход не начался
    expect(trackGoal).toHaveBeenCalledWith('pricing_pro_consent_missing');
    expect(trackGoal).not.toHaveBeenCalledWith('cta_pricing_pro');
  });

  it('после согласия подсказка уходит, и Pro ведёт гостя на регистрацию с выбранным тарифом', async () => {
    recurring = true;
    await renderPricing();
    await act(async () => { button('Перейти на Pro').click(); });

    await act(async () => { host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    expect(host.querySelector('[role="alert"]')).toBeNull();

    await act(async () => { button('Перейти на Pro').click(); });
    expect(url).toBe('/login?tab=signup&plan=pro');
    expect(trackGoal).toHaveBeenCalledWith('cta_pricing_pro');
  });

  it('смена периода снимает согласие: его текст стал другим', async () => {
    recurring = true;
    await renderPricing();
    const checkbox = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const period = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      .find((b) => b.textContent?.includes(label))!;

    await act(async () => { checkbox().click(); });
    await act(async () => { period('Месяц').click(); });
    expect(checkbox().checked).toBe(true);

    await act(async () => { period('Год').click(); });
    expect(checkbox().checked).toBe(false);
    await act(async () => { button('Перейти на Pro').click(); });
    expect(url).toBe('/');
  });

  it('Lifetime молчит об остатке, пока мест больше двадцати', async () => {
    slots = 21;
    await renderPricing();
    expect(host.textContent).toContain('Купить Lifetime');
    expect(host.textContent).toContain('Только первые 50 покупателей');
    expect(host.textContent).not.toContain('Осталось');
  });

  it('Lifetime показывает остаток мест, когда он известен', async () => {
    await renderPricing();

    expect(host.textContent).toContain('Осталось 10 мест');
  });

  it('пока остаток неизвестен, «Осталось …» не показывается', async () => {
    slots = null;
    await renderPricing();

    expect(host.textContent).not.toContain('Осталось');
    expect(host.textContent).toContain('Только первые 50 покупателей');
  });

  it('Lifetime шлёт свою цель', async () => {
    await renderPricing();
    await act(async () => { button('Купить Lifetime').click(); });

    expect(trackGoal).toHaveBeenCalledWith('cta_pricing_lifetime');
  });
});

it('в тарифах названы все форматы экспорта: Markdown — на Free, PDF — на Pro', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(LandingPricing)));
  });
  expect(host.textContent).toContain('Экспорт: TXT, HTML, Markdown и полный архив');
  expect(host.textContent).toContain('DOCX и PDF');
  act(() => root.unmount());
});

describe('условия рядом с ценой', () => {
  it('назван лимит статей энциклопедии и его снятие на Pro', async () => {
    await renderPricing();

    expect(host.textContent).toContain('Энциклопедия · до 10 статей');
    expect(host.textContent).toContain('Безлимит хронологии и энциклопедии');
  });

  it('говорит, что учебная книга не занимает бесплатное место и когда включаются пробные 7 дней', async () => {
    await renderPricing();

    expect(host.textContent).toContain('учебная книга в этот лимит не входит');
    expect(host.textContent).toContain('7 дней Pro без карты включатся сами, когда вы напишете 500 слов или загрузите рукопись');
  });
});
