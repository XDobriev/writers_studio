// @vitest-environment jsdom
// Страницы функций должны быть связаны с лендингом из текста, а не только из подвала.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LandingFeatures } from './LandingFeaturesSection';
import { LandingRelations } from './LandingRelations';
import { LandingStart } from './LandingStartSection';
import Landing from '../pages/Landing';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('./LandingPricingSection', () => ({ LandingPricing: () => null }));

(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, addEventListener() {}, removeEventListener() {},
})) as unknown as typeof window.matchMedia;

let root: Root;
let host: HTMLDivElement;
afterEach(() => { act(() => root.unmount()); host.remove(); });

function mount(section: () => React.ReactElement | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(MemoryRouter, null, createElement(section))); });
}

it('блок об отношениях ведёт на страницу связей персонажей и стоит сразу после первого экрана', () => {
  mount(Landing);
  const link = host.querySelector('a[href="/svyazi-personazhey"]');
  expect(link?.textContent).toContain('связи героев');
  const headings = [...host.querySelectorAll('h2')].map((h) => h.textContent);
  expect(headings[0]).toBe('Отношения героев меняются по главам');
  // Макеты скрыты от программ чтения с экрана: ссылка внутри них была бы недоступна.
  expect(link?.closest('[aria-hidden="true"]')).toBeNull();
});

it('в блоке отношений выбор главы меняет роли обоих героев, и блок доступен программам чтения', () => {
  mount(LandingRelations);
  const block = host.querySelector('.lnd-rel')!;
  expect(block.closest('[aria-hidden="true"]')).toBeNull();
  const roles = () => [...block.querySelectorAll('dd')].map((d) => d.textContent);
  expect(roles()).toEqual(['Проводник', 'Заказчица']);
  act(() => { [...block.querySelectorAll('button')].find((b) => b.textContent === 'Глава 5')!.click(); });
  expect(roles()).toEqual(['Спутник', 'Попутчица']);
  expect(block.textContent).toContain('Тайна.');
  expect(block.querySelector('[aria-pressed="true"]')!.textContent).toBe('Глава 5');
});

it('лендинг называет серии, офлайн и соавторов вместе с их границами', () => {
  mount(LandingFeatures);
  const text = host.querySelector('.lnd-also')!.textContent!;
  expect(text).toContain('Вторая книга доступна на Pro');
  expect(text).toContain('которую вы уже открывали на этом устройстве');
  expect(text).toContain('до трёх соавторов');
});

it('путь «рукопись в Word» ведёт на страницу переноса из Word', () => {
  mount(LandingStart);
  expect(host.querySelector('a[href="/import-docx"]')?.textContent).toContain('Word');
});

it('путь «только замысел» ведёт на регистрацию', () => {
  mount(LandingStart);
  expect(host.querySelector('a[href="/login?tab=signup"]')?.textContent).toBe('Начать новую книгу');
});
