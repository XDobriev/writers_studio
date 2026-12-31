// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import { SettingsSubscriptionTab } from './SettingsSubscriptionTab';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke },
    from: () => ({
      select() { return this; },
      eq() { return this; },
      in() { return this; },
      not() { return this; },
      is() { return this; },
      order() { return this; },
      limit() { return this; },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    }),
  },
}));

vi.mock('../lib/profiles', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/profiles')>(),
  getProfile: async () => serverProfile,
}));

const base: Profile = {
  user_id: 'reader', plan: 'pro', plan_expires_at: '2040-02-03T12:00:00Z',
  plan_interval: 'monthly', grandfathered: false, recurring_inv_id: '123', cancel_at_period_end: false,
  annual_renewal_at: null, annual_renewal_amount: null, renewal_pending: false, billing_attempts: 0,
  onboarded_at: null, user_dictionary: [], display_name: null, avatar_url: null,
  checklist_dismissed_at: null, first_export_at: null, trial_started_at: null, trial_ends_at: null, trial_used: true,
  paused_until: null,
};
/** Оплаченный период кончился, пауза идёт. */
const pausedExpired = { plan_expires_at: '2020-01-10T12:00:00Z', paused_until: '2040-03-03T12:00:00Z' };

let serverProfile: Profile;
let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

async function render(patch: Partial<Profile> = {}) {
  serverProfile = { ...base, ...patch };
  queryClient.setQueryData(QUERY_KEYS.profile('reader'), serverProfile);
  await act(async () => root.render(
    <QueryClientProvider client={queryClient}>
      <SettingsSubscriptionTab userId="reader" isActive />
    </QueryClientProvider>,
  ));
}

const text = () => (document.body.textContent ?? '').replace(/\s/g, ' ');
const buttons = () => [...document.body.querySelectorAll('button')];
const find = (label: string) => buttons().find(node => node.textContent === label);
const click = async (label: string) => {
  const match = find(label);
  if (!match) throw new Error(`Missing button: ${label}`);
  await act(async () => match.click());
};
const radio = async (label: string) => {
  const match = [...document.body.querySelectorAll('label')].find(node => node.textContent === label)?.querySelector('input');
  if (!match) throw new Error(`Missing radio: ${label}`);
  await act(async () => match.click());
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  invoke.mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('рядом с датой следующего списания названа сумма', async () => {
  await render();
  expect(text()).toContain('Следующее списание 3 февраля 2040 г. · 399 ₽');
});

describe('диалог отмены', () => {
  it('позволяет отменить автопродление без указания причины', async () => {
    invoke.mockResolvedValue({ data: { success: true }, error: null });
    await render();
    await click('Отменить подписку');
    const confirm = buttons().filter(node => node.textContent === 'Отменить подписку').at(-1)!;
    expect(confirm.disabled).toBe(false);
    await act(async () => confirm.click());
    expect(invoke).toHaveBeenCalledWith('cancel-subscription', { body: { reason: null, comment: '' } });
  });
  it('пауза предлагается после «Сейчас не пишу», отменить можно той же одной кнопкой', async () => {
    await render();
    await click('Отменить подписку');
    expect(find('Поставить на паузу')).toBeUndefined();
    await radio('Сейчас не пишу');
    expect(find('Поставить на паузу')).toBeDefined();
    expect(find('Отменить совсем')?.disabled).toBe(false);
    expect(text()).toContain('3 марта 2040 г. спишем 399 ₽');
    expect(text()).not.toContain('г..');
    await radio('3 месяца');
    expect(text()).toContain('3 мая 2040 г. спишем 399 ₽');
    await radio('Что-то работало неправильно');
    expect(find('Поставить на паузу')).toBeUndefined();
  });

  it('годовому плану паузу не предлагаем', async () => {
    await render({ plan_interval: 'annual' });
    await click('Отменить подписку');
    await radio('Дорого для меня');
    expect(find('Поставить на паузу')).toBeUndefined();
  });

  it('ставит на паузу запросом PUT и показывает дату', async () => {
    invoke.mockResolvedValue({ data: { status: 'paused', paused_until: '2040-04-03T12:00:00Z' }, error: null });
    await render();
    await click('Отменить подписку');
    await radio('Дорого для меня');
    await radio('2 месяца');
    serverProfile = { ...serverProfile, paused_until: '2040-04-03T12:00:00Z' };
    await click('Поставить на паузу');
    expect(invoke).toHaveBeenCalledWith('cancel-subscription', { method: 'PUT', body: { months: 2, reason: 'price', comment: '' } });
    expect(text()).toContain('Пауза до 3 апреля 2040');
    expect(text()).not.toContain('г..');
    expect(text()).not.toContain('Следующее списание');
  });

  it('отказ сервера назван по-русски, паузы на экране нет', async () => {
    invoke.mockResolvedValue({ data: null, error: { context: Response.json({ error: 'renewal_started' }, { status: 409 }) } });
    await render();
    await click('Отменить подписку');
    await radio('Сейчас не пишу');
    await click('Поставить на паузу');
    expect(text()).toContain('Списание за следующий период уже началось');
    expect(text()).not.toContain('Пауза до');
  });
});

describe('настройки на паузе', () => {
  it('в оплаченном периоде: дата, сумма, убрать паузу или отменить', async () => {
    invoke.mockResolvedValue({ data: { status: 'resumed', paused_until: null }, error: null });
    await render({ paused_until: '2040-03-03T12:00:00Z' });
    expect(text()).toContain('Пауза до 3 марта 2040');
    expect(text()).toContain('спишем 399 ₽');
    expect(find('Отменить подписку')).toBeDefined();
    expect(find('Перейти на годовой Pro')).toBeUndefined();
    serverProfile = { ...serverProfile, paused_until: null };
    await click('Убрать паузу');
    expect(invoke).toHaveBeenCalledWith('cancel-subscription', { method: 'PUT', body: { months: 0 } });
    expect(text()).toContain('Следующее списание 3 февраля 2040');
  });

  it('после конца периода: бесплатный план, «Вернуться сейчас» спрашивает про списание', async () => {
    invoke.mockResolvedValue({ data: { status: 'resumed', paused_until: '2020-02-01T00:00:00Z' }, error: null });
    await render(pausedExpired);
    expect(text()).toContain('Бесплатный план');
    expect(text()).toContain('Пауза до 3 марта 2040');
    expect(find('Перейти на Pro')).toBeUndefined();
    await click('Вернуться сейчас');
    expect(invoke).not.toHaveBeenCalled();
    expect(text()).toContain('Спишем 399 ₽ с той же карты в течение суток');
    serverProfile = { ...serverProfile, paused_until: '2020-02-01T00:00:00Z' };
    await click('Вернуться');
    expect(invoke).toHaveBeenCalledWith('cancel-subscription', { method: 'PUT', body: { months: 0 } });
    expect(text()).toContain('Пауза закончилась: спишем 399 ₽');
    expect(find('Вернуться сейчас')).toBeUndefined();
    expect(find('Отменить подписку')).toBeDefined();
  });

  it('не вышло вернуться: окно остаётся и называет причину', async () => {
    invoke.mockResolvedValue({ data: null, error: { context: Response.json({ error: 'db error' }, { status: 500 }) } });
    await render(pausedExpired);
    await click('Вернуться сейчас');
    await click('Вернуться');
    expect(document.body.querySelector('[role="alertdialog"]')?.textContent).toContain('Не удалось снять паузу');
  });

  it('отменить насовсем можно после конца периода, паузу в диалоге не предлагаем', async () => {
    invoke.mockResolvedValue({ data: { success: true, cancelled: true, expires_at: pausedExpired.plan_expires_at }, error: null });
    await render(pausedExpired);
    await click('Отменить подписку');
    await radio('Сейчас не пишу');
    expect(find('Поставить на паузу')).toBeUndefined();
    expect(text()).not.toContain('Доступ к Pro сохранится до');
    serverProfile = { ...serverProfile, cancel_at_period_end: true, paused_until: null };
    await act(async () => (buttons().filter(node => node.textContent === 'Отменить подписку').at(-1)!).click());
    expect(invoke).toHaveBeenCalledWith('cancel-subscription', { body: { reason: 'not_writing', comment: '' } });
    expect(text()).toContain('Подписка отменена, списаний не будет.');
    expect(text()).not.toContain('Пауза до');
  });

  it('списание после паузы не прошло: про это и сказано, отмена доступна', async () => {
    await render({ ...pausedExpired, paused_until: '2020-03-01T00:00:00Z', billing_attempts: 1 });
    expect(text()).toContain('Не удалось вернуть Pro после паузы');
    expect(find('Отменить подписку')).toBeDefined();
    expect(find('Оплатить Pro')).toBeDefined();
  });
});
