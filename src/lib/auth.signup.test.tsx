// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AuthProvider, useAuth } from './auth';
import { PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';

const signUp = vi.fn(async (_args: unknown) => ({ error: null }));
const verifyOtp = vi.fn(async (_args: unknown): Promise<{ error: { message: string } | null }> => ({ error: null }));
const rpc = vi.fn(async (_name: string, _args: unknown): Promise<{ error: { message: string } | null }> => ({ error: null }));

vi.mock('./supabase', () => ({
  supabaseConfigured: true,
  supabase: {
    auth: {
      signUp: (args: unknown) => signUp(args),
      verifyOtp: (args: unknown) => verifyOtp(args),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    functions: { invoke: async () => ({ data: { token_hash: 'hash' }, error: null }) },
    rpc: (name: string, args: unknown) => rpc(name, args),
  },
}));

let api!: ReturnType<typeof useAuth>;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  const Probe = () => { api = useAuth(); return null; };
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(AuthProvider, null, createElement(Probe))));
});
afterEach(() => { act(() => root.unmount()); });

const rememberSource = (accepted = true) => {
  sessionStorage.setItem('signup_source', JSON.stringify({ source: 'vk', landing: '/', at: Date.now() }));
  if (accepted) localStorage.setItem('cookie_consent_v1', 'accepted');
};

describe('регистрация по почте', () => {
  it('передаёт редакцию согласия', async () => {
    await act(async () => { await api.signUp('a@example.test', 'secret1', false); });
    expect(signUp).toHaveBeenCalledWith({
      email: 'a@example.test',
      password: 'secret1',
      options: { data: { marketing_consent: false, pd_consent_revision: PD_CONSENT_REVISION } },
    });
  });

  it.each([null, 'rejected'])('не передаёт источник без принятия аналитики: %s', async (choice) => {
    rememberSource(false);
    if (choice) localStorage.setItem('cookie_consent_v1', choice);
    await act(async () => { await api.signUp('a@example.test', 'secret1', false); });
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({
      options: { data: expect.not.objectContaining({ signup_source: expect.anything() }) },
    }));
    await act(async () => { await api.signInWithVk('token', 1); });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('передаёт источник, если он известен', async () => {
    rememberSource();
    await act(async () => { await api.signUp('a@example.test', 'secret1', false); });
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({
      options: { data: expect.objectContaining({ signup_source: expect.objectContaining({ source: 'vk', landing: '/' }) }) },
    }));
  });
});

describe('вход через VK', () => {
  it('после входа сохраняет источник, сбой учёта входу не мешает', async () => {
    rememberSource();
    rpc.mockResolvedValueOnce({ error: { message: 'no function' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let result: { error: string | null } | undefined;
    await act(async () => { result = await api.signInWithVk('token', 1); });
    expect(result).toEqual({ error: null });
    expect(rpc).toHaveBeenCalledWith('record_signup_source', { p_source: expect.objectContaining({ source: 'vk' }) });
    warn.mockRestore();
  });

  it('неудачный вход и неизвестный источник ничего не пишут', async () => {
    await act(async () => { await api.signInWithVk('token', 1); });
    rememberSource();
    verifyOtp.mockResolvedValueOnce({ error: { message: 'expired' } });
    await act(async () => { await api.signInWithVk('token', 1); });
    expect(rpc).not.toHaveBeenCalled();
  });
});
