// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ profile: null as unknown }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../lib/queries', () => ({ useProfile: () => ({ data: state.profile }), QUERY_KEYS: {} }));
vi.mock('./UpgradeModal', () => ({ UpgradeModal: () => <div data-testid="plans" /> }));
import { TrialNotice } from './TrialNotice';

const profileEndingIn = (days: number) => ({ plan: 'free', plan_expires_at: null, trial_used: true, trial_started_at: '2026-01-01T00:00:00Z', trial_ends_at: new Date(Date.now() + days * 86_400_000).toISOString() });
let root: Root;
let host: HTMLDivElement;
const render = () => { host = document.createElement('div'); root = createRoot(host); act(() => root.render(<TrialNotice />)); };
beforeEach(() => localStorage.clear());
afterEach(() => act(() => root.unmount()));

it('во время пробы называет срок, что карта не нужна и что останется', () => {
  state.profile = profileEndingIn(5);
  render();
  expect(host.querySelector('h2')?.textContent).toMatch(/^Pro включён до \d+ [а-я]+$/);
  expect(host.textContent).toContain('карта не нужна');
  expect(host.textContent).toContain('всё написанное останется');
  expect(host.textContent).not.toContain('Посмотреть тарифы');
});

it('закрытая карточка не возвращается, но о конце пробы сообщает', () => {
  state.profile = profileEndingIn(5);
  render();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Скрыть сообщение о пробной неделе"]')!.click());
  expect(host.innerHTML).toBe('');
  act(() => root.unmount());
  render();
  expect(host.innerHTML).toBe('');
  act(() => root.unmount());

  state.profile = profileEndingIn(-1);
  render();
  expect(host.querySelector('h2')?.textContent).toBe('Пробная неделя Pro закончилась');
  act(() => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Посмотреть тарифы')!.click());
  expect(host.querySelector('[data-testid="plans"]')).not.toBeNull();
});

it('без пробы карточки нет', () => {
  state.profile = { plan: 'free', plan_expires_at: null, trial_used: false, trial_started_at: null, trial_ends_at: null };
  render();
  expect(host.innerHTML).toBe('');
});
