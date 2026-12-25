// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ConfirmEmail from './ConfirmEmail';

const confirm = vi.fn();
vi.mock('../lib/marketingConsent', () => ({ confirmContactEmail: (t: string) => confirm(t) }));

const TOKEN = 'a1'.repeat(32);
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); confirm.mockReset(); vi.unstubAllGlobals(); });
const open = (token: string) => act(async () => root.render(<MemoryRouter initialEntries={[`/confirm-email?token=${token}`]}><ConfirmEmail /></MemoryRouter>));

it('подтверждает только по кнопке', async () => {
  confirm.mockResolvedValue(true);
  await open(TOKEN);
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => host.querySelector('button')!.click());
  expect(confirm).toHaveBeenCalledWith(TOKEN);
  expect(host.textContent).toContain('Почта подтверждена');
  expect(host.querySelector('a[href="/books"]')).not.toBeNull();
});

it('устаревшая и испорченная ссылка говорит, что делать', async () => {
  confirm.mockResolvedValue(false);
  await open(TOKEN);
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toContain('Ссылка не действует');
  await act(async () => root.unmount());
  root = createRoot(host);
  await open('abc');
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).toContain('в настройках профиля');
});
