// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile } from '../lib/profiles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ email: 'tg-1@telegram.local' }));
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { rpc, functions: { invoke: vi.fn() } } }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', email: state.email } }) }));
import { SettingsLetters } from './SettingsLetters';

let root: Root;
let host: HTMLDivElement;
const render = (over: Partial<Profile>) => {
  host = document.createElement('div');
  root = createRoot(host);
  const profile = { marketing_consent: true, offers_consent: true, contact_email: null, contact_email_pending: null, ...over } as Profile;
  act(() => root.render(<QueryClientProvider client={new QueryClient()}><SettingsLetters profile={profile} /></QueryClientProvider>));
};
const buttons = () => Array.from(host.querySelectorAll('button')).map((b) => b.textContent);

beforeEach(() => { state.email = 'tg-1@telegram.local'; rpc.mockReset().mockResolvedValue({ error: null }); });
afterEach(() => act(() => root.unmount()));

it('Telegram без адреса: предлагает указать почту', () => {
  render({ marketing_consent: false });
  expect(host.querySelector('input[type="email"]')).not.toBeNull();
  expect(buttons()).toEqual(['Присылать']);
});

it('срок подтверждения вышел: согласие ещё есть, и его можно отозвать', async () => {
  render({});
  expect(buttons()).toEqual(['Присылать', 'Не присылать письма']);
  await act(async () => Array.from(host.querySelectorAll('button')).at(-1)!.click());
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: false });
});

it('адрес ждёт подтверждения: называет его и отправляет ещё раз', () => {
  render({ contact_email_pending: 'anna@mail.ru' });
  expect(host.textContent).toContain('Ждём подтверждения: anna@mail.ru');
  expect(host.querySelector<HTMLInputElement>('input[type="email"]')!.value).toBe('anna@mail.ru');
  expect(buttons()).toEqual(['Отправить ещё раз', 'Не присылать письма']);
});

it('подтверждённый адрес можно сменить или отказаться от писем', async () => {
  render({ contact_email: 'anna@mail.ru' });
  expect(host.textContent).toContain('Приходят на anna@mail.ru');
  expect(host.querySelector('form')).toBeNull();
  act(() => host.querySelectorAll('button')[0].click());
  expect(host.querySelector('form')).not.toBeNull();
  await act(async () => Array.from(host.querySelectorAll('button')).at(-1)!.click());
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: false });
});

it('вошедший по почте: о предложениях сказано до согласия, прежнее согласие названо своим текстом', async () => {
  state.email = 'anna@example.test';
  render({ marketing_consent: false, offers_consent: false });
  expect(host.textContent).toContain('предложения по тарифам');
  rpc.mockResolvedValue({ error: new Error('offline') });
  await act(async () => host.querySelector<HTMLInputElement>('input')!.click());
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: true });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Не удалось сохранить');
  act(() => root.unmount());

  render({ offers_consent: false });
  expect(host.textContent).not.toContain('предложения');
});

it('«Сменить адрес» переводит фокус в поле почты, отказ — на заголовок раздела (B-70)', () => {
  const client = new QueryClient();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const show = (over: Partial<Profile>) => act(() => root.render(
    <QueryClientProvider client={client}>
      <SettingsLetters profile={{ marketing_consent: true, offers_consent: true, contact_email: null, contact_email_pending: null, ...over } as Profile} />
    </QueryClientProvider>,
  ));
  show({ contact_email: 'anna@mail.ru' });
  const [change] = host.querySelectorAll('button');
  act(() => { change.focus(); change.click(); });
  expect(document.activeElement).toBe(host.querySelector('input[type="email"]'));
  Array.from(host.querySelectorAll('button')).at(-1)!.focus();
  show({ marketing_consent: false });
  expect(document.activeElement).toBe(host.querySelector('h3'));
  host.remove();
});
