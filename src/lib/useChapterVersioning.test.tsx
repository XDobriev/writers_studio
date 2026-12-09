// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUERY_KEYS } from './queries';
import { useChapterVersioning } from './useChapterVersioning';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./versions', () => ({
  createVersion: vi.fn().mockResolvedValue(undefined),
  createVersionKeepAlive: vi.fn(),
}));
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

let root: Root;
let client: QueryClient;
let api: ReturnType<typeof useChapterVersioning>;

function Probe() {
  api = useChapterVersioning({ chapterId: 'c1', userId: 'u1', isPro: true });
  return null;
}

const isStale = () => client.getQueryState(QUERY_KEYS.chapterVersions('c1'))?.isInvalidated;

beforeEach(() => {
  vi.useFakeTimers();
  // Без gcTime кэш без подписчиков удалился бы за «30 минут» теста таймера.
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(QUERY_KEYS.chapterVersions('c1'), []);
  root = createRoot(document.createElement('div'));
  act(() => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  api.onContentTracked('<p>было</p>');
  api.onContentTracked('<p>стало</p>');
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('автокопия обновляет список версий', () => {
  it('по таймеру', async () => {
    await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
    expect(isStale()).toBe(true);
  });

  it('при уходе с главы', async () => {
    await act(async () => { api.onChapterSwitch('c1'); });
    expect(isStale()).toBe(true);
  });
});
