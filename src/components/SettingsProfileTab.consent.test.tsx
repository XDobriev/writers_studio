// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { SettingsProfileTab } from './SettingsProfileTab';
import { QUERY_KEYS } from '../lib/queries';

const getProfile = vi.hoisted(() => vi.fn());
const updateDisplayName = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => ({ id: 'u1', email: 'a@example.com', user_metadata: {} }));
const auth = vi.hoisted(() => ({ signingOut: false, signOut: vi.fn() }));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user, signOut: auth.signOut, signingOut: auth.signingOut, updatePassword: vi.fn() }),
  translateAuthError: (e: unknown) => String(e),
}));
vi.mock('../lib/profiles', () => ({ getProfile, updateDisplayName, getRegistrationOpen: vi.fn() }));

test('перечитывает согласие при открытии настроек, даже если кэш ещё свежий', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new QueryClient();
  // Отписались по ссылке из письма: в кэше ещё true, в базе уже false.
  client.setQueryData(QUERY_KEYS.profile('u1'), { marketing_consent: true });
  getProfile.mockResolvedValue({ marketing_consent: false });

  const el = document.createElement('div');
  const root = createRoot(el);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter><SettingsProfileTab /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  act(() => root.unmount());
});

// B-47: выход занимает до секунды (ждём ответа других вкладок) — кнопка должна показывать «занято».
test('кнопка выхода неактивна, пока выход идёт', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new QueryClient();
  getProfile.mockResolvedValue({ marketing_consent: false });
  const el = document.createElement('div');
  const root = createRoot(el);
  const render = async (signingOut: boolean) => {
    auth.signingOut = signingOut;
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter><SettingsProfileTab /></MemoryRouter>
        </QueryClientProvider>,
      );
    });
  };
  const button = () => el.querySelector<HTMLButtonElement>('.settings-signout-btn')!;

  await render(false);
  expect(button().disabled).toBe(false);
  expect(button().textContent).toBe('Выйти из аккаунта');

  await render(true);
  expect(button().disabled).toBe(true);
  expect(button().textContent).toBe('Выходим…');
  act(() => root.unmount());
});

// Поле, открытое до загрузки, теряло набранное, а «0 слов» выдавало незагруженный словарь за пустой.
test('пока профиль не загружен, имя закрыто и словарь без числа; после сбоя — «Повторить»', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let fail: (e: Error) => void = () => {};
  getProfile.mockReset()
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
    .mockResolvedValue({ marketing_consent: false, display_name: 'Анна', user_dictionary: ['маяк', 'вельд'] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  act(() => root.render(
    <QueryClientProvider client={client}><MemoryRouter><SettingsProfileTab /></MemoryRouter></QueryClientProvider>,
  ));
  const name = () => el.querySelector<HTMLInputElement>('#settings-name')!;
  const retry = () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Повторить');
  expect(name().disabled).toBe(true);
  expect(name().placeholder).toBe('Загрузка…');
  expect(el.textContent).not.toContain('0 слов');
  expect(retry()).toBeUndefined();

  fail(new Error('internal error'));
  await settle();
  expect(el.querySelector('[role="alert"]')!.textContent).toContain('Профиль не загрузился');
  expect(el.textContent).not.toContain('0 слов');

  act(() => { retry()!.focus(); retry()!.click(); });
  await settle();
  expect(name().disabled).toBe(false);
  expect(name().value).toBe('Анна');
  expect(el.textContent).toContain('2 слова');
  expect(retry()).toBeUndefined();
  expect(el.contains(document.activeElement)).toBe(true);
  act(() => root.unmount());
  el.remove();
});

// Enter в поле имени ничего не делал, а дописанное во время записи стирал ответ сервера.
test('Enter сохраняет имя один раз, на время записи поле не принимает текст', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  getProfile.mockReset().mockResolvedValue({ marketing_consent: false, display_name: 'Анна' });
  let done: () => void = () => {};
  updateDisplayName.mockReset().mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><SettingsProfileTab /></MemoryRouter></QueryClientProvider>,
  ));
  await settle();
  const name = () => el.querySelector<HTMLInputElement>('#settings-name')!;
  // Отправка формы — то, что браузер делает по Enter в поле.
  const enter = () => act(async () => { name().form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

  await enter();
  expect(updateDisplayName).not.toHaveBeenCalled();

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name(), 'Мария');
    name().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await enter();
  await enter();
  expect(updateDisplayName.mock.calls).toEqual([['u1', 'Мария']]);
  expect(name().readOnly).toBe(true);

  getProfile.mockResolvedValue({ marketing_consent: false, display_name: 'Мария' });
  done();
  await settle();
  expect(name().readOnly).toBe(false);
  expect(name().value).toBe('Мария');
  act(() => root.unmount());
  el.remove();
});
