// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../lib/supabase';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ profile: null as unknown, email: 'anna@example.test' }));
const { rpc, invoke } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { rpc, functions: { invoke } } }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', email: state.email } }) }));
vi.mock('../lib/queries', () => ({ useProfile: () => ({ data: state.profile }), QUERY_KEYS: { profile: (id: string) => ['profile', id] } }));
vi.mock('./UpgradeModal', () => ({ UpgradeModal: () => <div data-testid="plans" /> }));
import { TrialNotice } from './TrialNotice';

const base = { plan: 'free', plan_expires_at: null, marketing_consent: false, marketing_consent_at: null, letters_answered_at: null };
const profileEndingIn = (days: number, over = {}) => ({ ...base, trial_used: true, trial_started_at: '2026-01-01T00:00:00Z', trial_ends_at: new Date(Date.now() + days * 86_400_000).toISOString(), ...over });
const answered = { letters_answered_at: '2026-12-25T00:00:00Z' };
const BOOKS = [{ user_id: 'u1', is_sample: false, words: 900, imported_words: 0 }] as Book[];
let root: Root;
let host: HTMLDivElement;
const render = (books: Book[] = []) => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<QueryClientProvider client={new QueryClient()}><TrialNotice books={books} /></QueryClientProvider>));
};
const button = (text: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text);
const press = (text: string) => act(async () => { button(text)!.click(); });
const titles = () => Array.from(host.querySelectorAll('h2')).map((h) => h.textContent);
const typeEmail = (value: string) => act(() => {
  const input = host.querySelector<HTMLInputElement>('input[type="email"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const agree = () => act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());

beforeEach(() => {
  localStorage.clear();
  state.email = 'anna@example.test';
  rpc.mockReset().mockResolvedValue({ error: null });
  invoke.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('во время пробы называет срок, что карта не нужна и что останется', () => {
  state.profile = profileEndingIn(5);
  render();
  expect(titles()).toEqual([expect.stringMatching(/^Pro включён до \d+ [а-я]+$/)]);
  expect(host.textContent).toContain('карта не нужна');
  expect(host.textContent).toContain('всё написанное останется');
  expect(host.textContent).not.toContain('Посмотреть тарифы');
});

it('закрытая карточка не возвращается, но о конце пробы сообщает', () => {
  state.profile = profileEndingIn(5);
  render();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Скрыть сообщение о пробной неделе"]')!.click());
  expect(host.innerHTML).toBe('');
  expect(rpc).not.toHaveBeenCalled();
  act(() => root.unmount());
  render();
  expect(host.innerHTML).toBe('');
  act(() => root.unmount());

  state.profile = profileEndingIn(-1);
  render();
  expect(titles()).toEqual(['Пробная неделя Pro закончилась']);
  act(() => button('Посмотреть тарифы')!.click());
  expect(host.querySelector('[data-testid="plans"]')).not.toBeNull();
});

it('без пробы и повода для вопроса карточки нет', () => {
  state.profile = { ...base, trial_used: false, trial_started_at: null, trial_ends_at: null };
  render(BOOKS);
  expect(host.innerHTML).toBe('');
});

it('вопрос о письмах: галочка пустая, без неё согласие не уходит, с ней остаётся подтверждение', async () => {
  state.profile = profileEndingIn(5);
  render(BOOKS);
  expect(titles()[1]).toBe('Присылать письма о вашей книге?');
  expect(host.textContent).toContain('предложения по тарифам');
  expect(host.querySelector('input[type="email"]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  await press('Присылать');
  expect(rpc).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Отметьте согласие');

  agree();
  await press('Присылать');
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: true });
  state.profile = profileEndingIn(5, { ...answered, marketing_consent: true });
  act(() => root.render(<QueryClientProvider client={new QueryClient()}><TrialNotice books={BOOKS} /></QueryClientProvider>));
  expect(titles()).toHaveLength(2);
});

it('«Не нужно» убирает только вопрос, карточка о пробе остаётся', async () => {
  state.profile = profileEndingIn(5);
  render(BOOKS);
  await press('Не нужно');
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: false });
  expect(titles()).toHaveLength(1);
  expect(document.activeElement).toBe(host.querySelector('section'));
  act(() => root.unmount());
  render(BOOKS);
  expect(titles()).toHaveLength(1);
});

it('проба давно закончилась: вопрос приходит отдельной карточкой, крестик считается отказом', () => {
  state.profile = profileEndingIn(-60);
  render(BOOKS);
  expect(titles()).toEqual(['Присылать письма о вашей книге?']);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Закрыть и не получать письма"]')!.click());
  expect(host.innerHTML).toBe('');
  expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: false });
});

it('после согласия вопрос не возвращается, даже если страница открылась со старым профилем из кэша', async () => {
  state.profile = profileEndingIn(-60);
  render(BOOKS);
  agree();
  await press('Присылать');
  act(() => root.unmount());
  host.remove();
  render(BOOKS);
  expect(host.innerHTML).toBe('');
});

it('ответ в другой вкладке убирает вопрос: устаревшая карточка не отзовёт согласие', () => {
  state.profile = profileEndingIn(5);
  render(BOOKS);
  expect(button('Не нужно')).toBeDefined();
  localStorage.setItem('letters_question_u1', '1');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'letters_question_u1', newValue: '1' })); });
  expect(button('Не нужно')).toBeUndefined();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Скрыть сообщение о пробной неделе"]')!.click());
  expect(rpc).not.toHaveBeenCalled();
});

it('крестик после согласия его не отменяет', async () => {
  state.profile = profileEndingIn(-60);
  render(BOOKS);
  agree();
  await press('Присылать');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Письма включены');
  act(() => host.querySelector<HTMLButtonElement>('.trial-note__close')!.click());
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('вошедшему через Telegram нужна почта: ошибка называется, письмо уходит, адрес можно исправить', async () => {
  state.email = 'tg-1@telegram.local';
  state.profile = profileEndingIn(5);
  render(BOOKS);
  agree();
  await press('Присылать');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Укажите почту');
  expect(document.activeElement).toBe(host.querySelector('input[type="email"]'));

  typeEmail(' anna@mail.ru ');
  invoke.mockResolvedValueOnce({ error: { context: { json: async () => ({ error: 'rate_limit' }) } } });
  await press('Присылать');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('За сутки');
  // После ответа профиль уже с согласием: форма не должна пропасть вместе с вопросом.
  invoke.mockImplementationOnce(async () => {
    state.profile = profileEndingIn(5, { ...answered, marketing_consent: true, contact_email_pending: 'anna@mail.ru' });
    return { error: null };
  });
  await press('Присылать');
  expect(invoke).toHaveBeenLastCalledWith('confirm-contact-email', { body: { email: 'anna@mail.ru' } });
  expect(rpc).not.toHaveBeenCalled();
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Отправили письмо на anna@mail.ru');
  await press('Исправить адрес');
  expect(host.querySelector<HTMLInputElement>('input[type="email"]')!.value).toBe('anna@mail.ru');
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  // Согласие уже дано: отказ от писем теперь в настройках, крестик его не отменяет.
  expect(button('Не нужно')).toBeUndefined();
  act(() => host.querySelector<HTMLButtonElement>('.trial-note__close')!.click());
  expect(host.innerHTML).toBe('');
  expect(rpc).not.toHaveBeenCalled();
});
