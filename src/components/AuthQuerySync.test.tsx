// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, type DefaultOptions } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { AuthQuerySync } from './AuthQuerySync';

const auth = vi.hoisted(() => ({ session: null as object | null, isOfflineSession: false }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ ...auth }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = ['chapters', 'book-1'];
const WEEK = 7 * 24 * 60 * 60_000;

function mount(session: object | null, defaultOptions?: DefaultOptions) {
  const client = new QueryClient({ defaultOptions });
  const root = createRoot(document.createElement('div'));
  const show = async (next: object | null) => {
    auth.session = next;
    await act(async () => {
      root.render(<QueryClientProvider client={client}><AuthQuerySync /></QueryClientProvider>);
    });
  };
  return { client, show, ready: show(session) };
}

describe('AuthQuerySync', () => {
  // Пока открыто окно «Сессия завершена», страница под ним смонтирована и спрашивает сервер без
  // сессии. RLS отвечает ей не ошибкой, а пустым списком: после входа книга выглядела пустой.
  it('пустые ответы, полученные без сессии, не переживают повторный вход', async () => {
    const { client, show, ready } = mount({ access_token: 'old' });
    await ready;
    await show(null);
    client.setQueryData(KEY, []);
    await show({ access_token: 'new' });
    expect(client.getQueryData(KEY)).toBeUndefined();
  });

  // Срок кэша — это срок офлайн-данных: со стандартными 5 минутами раздел книги стирался и с устройства.
  it('вход, выход и повторный вход сохраняют срок кэша и правила повторов', async () => {
    const retry = () => false;
    const { client, show, ready } = mount({ access_token: 'old' }, { queries: { gcTime: WEEK, retry } });
    await ready;
    expect(client.getDefaultOptions().queries).toEqual({ gcTime: WEEK, retry, enabled: true });
    await show(null);
    expect(client.getDefaultOptions().queries).toEqual({ gcTime: WEEK, retry, enabled: false });
    await show({ access_token: 'new' });
    expect(client.getDefaultOptions().queries).toEqual({ gcTime: WEEK, retry, enabled: true });
  });

  it('обновление токена кэш не трогает', async () => {
    const { client, show, ready } = mount({ access_token: 'old' });
    await ready;
    client.setQueryData(KEY, ['глава']);
    await show({ access_token: 'new' });
    expect(client.getQueryData(KEY)).toEqual(['глава']);
  });
});
