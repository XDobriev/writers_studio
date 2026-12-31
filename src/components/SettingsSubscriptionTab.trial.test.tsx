// @vitest-environment jsdom
// Во время пробной недели настройки говорят, что будет после неё (D-21).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile } from '../lib/profiles';
import { SettingsSubscriptionTab } from './SettingsSubscriptionTab';

const state = vi.hoisted(() => ({ profile: null as unknown }));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    from: () => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (result: unknown) => void) => resolve({ data: null, error: null }),
      };
      for (const method of ['select', 'eq', 'in', 'not', 'is', 'order', 'limit']) chain[method] = () => chain;
      return chain;
    },
  },
}));

vi.mock('../lib/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/queries')>(),
  useProfile: () => ({ data: state.profile }),
}));

const free: Profile = {
  user_id: 'author', plan: 'free', plan_expires_at: null,
  plan_interval: 'monthly', grandfathered: false, recurring_inv_id: null, cancel_at_period_end: false,
  annual_renewal_at: null, annual_renewal_amount: null, renewal_pending: false, billing_attempts: 0,
  onboarded_at: null, user_dictionary: [], display_name: null, avatar_url: null,
  checklist_dismissed_at: null, first_export_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false,
};

let container: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(
  <QueryClientProvider client={new QueryClient()}>
    <SettingsSubscriptionTab userId="author" isActive />
  </QueryClientProvider>,
));
const HEADING = 'Что будет после пробной недели';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('во время пробы называет, что останется и что закроется', async () => {
  state.profile = { ...free, trial_used: true, trial_started_at: '2040-01-01T00:00:00Z', trial_ends_at: '2040-01-08T12:00:00Z' };
  await render();
  const text = container.textContent!;
  expect(text).toContain(HEADING);
  expect(text).toContain('можно читать, править и скачивать в TXT, HTML и Markdown');
  expect(text).toContain('1 книга, 3 героя, 10 событий и 10 статей энциклопедии');
  expect(text).toContain('10 последних автокопий');
  expect(text).toContain('Версии с вашими названиями сохранятся и снова откроются на Pro');
});

it('без пробы блока нет', async () => {
  state.profile = free;
  await render();
  expect(container.textContent).not.toContain(HEADING);
});
