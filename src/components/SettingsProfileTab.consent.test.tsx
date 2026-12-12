// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { SettingsProfileTab } from './SettingsProfileTab';
import { QUERY_KEYS } from '../lib/queries';

const getProfile = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => ({ id: 'u1', email: 'a@example.com', user_metadata: {} }));
const auth = vi.hoisted(() => ({ signingOut: false, signOut: vi.fn() }));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user, signOut: auth.signOut, signingOut: auth.signingOut, updatePassword: vi.fn() }),
  translateAuthError: (e: unknown) => String(e),
}));
vi.mock('../lib/profiles', () => ({ getProfile, updateDisplayName: vi.fn(), getRegistrationOpen: vi.fn() }));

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
