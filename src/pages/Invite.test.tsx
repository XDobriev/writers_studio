// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Invite from './Invite';
import { CollaboratorError } from '../lib/collaborators';

const acceptInvitation = vi.fn();

const signOut = vi.fn();

vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me', email: 'me@example.com' }, signOut, signingOut: false }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Марта' }) }));
vi.mock('../lib/collaborators', async (orig) => ({
  ...(await orig<typeof import('../lib/collaborators')>()),
  acceptInvitation: (...a: unknown[]) => acceptInvitation(...a),
}));

let root: Root;
let host: HTMLDivElement;
let invalidated: unknown[][] = [];

function Where() {
  return createElement('div', { 'data-testid': 'where' }, useLocation().pathname);
}

function mount() {
  const qc = new QueryClient();
  const orig = qc.invalidateQueries.bind(qc);
  qc.invalidateQueries = ((f: { queryKey: unknown[] }) => { invalidated.push(f.queryKey); return orig(f); }) as typeof qc.invalidateQueries;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(QueryClientProvider, { client: qc },
      createElement(MemoryRouter, { initialEntries: ['/invite/tok123'] },
        createElement(Routes, null,
          createElement(Route, { path: '/invite/:token', element: createElement(Invite) }),
          createElement(Route, { path: '*', element: createElement(Where) })))));
  });
}

const button = () => [...host.querySelectorAll('button')].find((b) => /Принять|Повторить/.test(b.textContent ?? ''))!;

beforeEach(() => { acceptInvitation.mockReset(); invalidated = []; });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('Invite', () => {
  it('не принимает приглашение само, только по кнопке', () => {
    mount();
    expect(acceptInvitation).not.toHaveBeenCalled();
    expect(button()).toBeTruthy();
  });

  it('по кнопке принимает токен из ссылки, обновляет списки и открывает книгу', async () => {
    acceptInvitation.mockResolvedValue('book-9');
    mount();
    await act(async () => { button().click(); });
    expect(acceptInvitation).toHaveBeenCalledWith('tok123');
    expect(invalidated).toContainEqual(['books', 'me']);
    expect(invalidated).toContainEqual(['my-collaborations', 'me']);
    expect(host.querySelector('[data-testid="where"]')?.textContent).toBe('/books/book-9');
  });

  it('до принятия видно, в каком аккаунте появится книга, и его можно сменить', async () => {
    mount();
    expect(host.textContent).toContain('Вы вошли как Марта, me@example.com');
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Войти под другим аккаунтом')!.click(); });
    expect(signOut).toHaveBeenCalledOnce();
    expect(acceptInvitation).not.toHaveBeenCalled();
  });

  it('недействительное приглашение: сообщение без кнопки повтора', async () => {
    acceptInvitation.mockRejectedValue(new CollaboratorError('invalid_invitation', 'Приглашение недействительно: тест'));
    mount();
    await act(async () => { button().click(); });
    expect(host.textContent).toContain('Приглашение недействительно: тест');
    expect(button()).toBeUndefined();
  });

  it('сбой сети: можно повторить', async () => {
    acceptInvitation.mockRejectedValueOnce(new CollaboratorError('unknown', 'Не удалось принять приглашение.'));
    mount();
    await act(async () => { button().click(); });
    expect(button().textContent).toBe('Повторить');
    acceptInvitation.mockResolvedValue('b2');
    await act(async () => { button().click(); });
    expect(host.querySelector('[data-testid="where"]')?.textContent).toBe('/books/b2');
  });
});
