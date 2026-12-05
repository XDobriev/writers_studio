// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider, useAuth } from './auth';
import { PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';

const signUp = vi.fn(async (_args: unknown) => ({ error: null }));

vi.mock('./supabase', () => ({
  supabaseConfigured: true,
  supabase: {
    auth: {
      signUp: (args: unknown) => signUp(args),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

describe('регистрация по почте', () => {
  it('передаёт редакцию согласия', async () => {
    let api!: ReturnType<typeof useAuth>;
    const Probe = () => { api = useAuth(); return null; };
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(AuthProvider, null, createElement(Probe))));
    await act(async () => { await api.signUp('a@example.test', 'secret1', false); });
    expect(signUp).toHaveBeenCalledWith({
      email: 'a@example.test',
      password: 'secret1',
      options: { data: { marketing_consent: false, pd_consent_revision: PD_CONSENT_REVISION } },
    });
    act(() => root.unmount());
  });
});
