// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsSubscriptionTab } from './SettingsSubscriptionTab';

const { state, schedule } = vi.hoisted(() => ({
  state: {
    plan: 'pro', planLoaded: true, isTrial: false, planExpiresAt: '2040-02-03T18:00:00Z',
    planInterval: 'monthly', grandfathered: false, hasRecurring: true, cancelAtPeriodEnd: false,
    annualRenewalAt: null as string | null, annualRenewalAmount: null as number | null,
  },
  schedule: vi.fn().mockResolvedValue(true),
}));

vi.mock('../lib/useSubscription', () => ({
  useSubscription: () => ({ ...state, handleAnnualRenewal: schedule }),
}));

let container: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(<SettingsSubscriptionTab userId="reader" isActive />));

function button(label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find(node => node.textContent === label);
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  schedule.mockClear();
  state.annualRenewalAt = null;
  state.annualRenewalAmount = null;
  state.planInterval = 'monthly';
  state.plan = 'pro';
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('requires fresh consent for the displayed annual amount and date', async () => {
  await render();
  await act(async () => button('Перейти на годовой Pro').click());
  expect(container.textContent?.replace(/\s/g, ' ')).toContain('3 490 ₽');
  expect(container.textContent).toContain('3 февраля 2040');
  expect(button('Подтвердить переход').disabled).toBe(true);
  await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
  await act(async () => button('Подтвердить переход').click());
  expect(schedule).toHaveBeenCalledWith(3490);
});

it('shows the saved annual amount and lets the user keep monthly renewal', async () => {
  state.annualRenewalAt = state.planExpiresAt;
  state.annualRenewalAmount = 2900;
  await render();
  expect(container.textContent?.replace(/\s/g, ' ')).toContain('2 900 ₽');
  await act(async () => button('Отменить переход').click());
  expect(schedule).toHaveBeenCalledWith(null);
});

it('requires reconfirmation when the server asks the user to review updated terms', async () => {
  schedule.mockResolvedValueOnce(false);
  await render();
  await act(async () => button('Перейти на годовой Pro').click());
  await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
  await act(async () => button('Подтвердить переход').click());
  expect(button('Подтвердить переход').disabled).toBe(true);
});

it('offers undo if the date passed before an annual charge was claimed', async () => {
  state.plan = 'free';
  state.annualRenewalAt = '2020-01-01T12:00:00Z';
  state.annualRenewalAmount = 3490;
  await render();
  await act(async () => button('Отменить переход').click());
  expect(schedule).toHaveBeenCalledWith(null);
});
