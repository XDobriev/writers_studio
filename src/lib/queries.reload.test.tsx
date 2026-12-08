// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QUERY_KEYS, useCheckedOnOpen, useDraftScenes, useNotes, useRegistrationOpen, useTimelineEvents } from './queries';
import { listDraftScenes, type DraftScene } from './draftScenes';
import { clearOfflineStore, upsertOutboxItem } from './offlineStore';
import { fetchNotes, type Note } from './notes';
import { getRegistrationOpen } from './profiles';
import { listTimelineEvents, type TimelineEvent } from './timeline';

vi.mock('./supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('./notes', () => ({ fetchNotes: vi.fn() }));
vi.mock(import('./draftScenes'), async (importOriginal) => ({
  ...await importOriginal(),
  listDraftScenes: vi.fn(),
}));
vi.mock(import('./profiles'), async (importOriginal) => ({
  ...await importOriginal(),
  getRegistrationOpen: vi.fn(),
}));
vi.mock('./timeline', () => ({ listTimelineEvents: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('loads the registration flag for a guest with queries disabled by default', async () => {
  vi.mocked(getRegistrationOpen).mockResolvedValue(false);
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const container = document.createElement('div');
  const root = createRoot(container);
  function Probe() {
    const { data } = useRegistrationOpen();
    return <span>{data === false ? 'closed' : 'open'}</span>;
  }
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(container.textContent).toBe('closed');
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});

it('reload rechecks a fresh persisted notes list that predates the saved note', async () => {
  const note = { id: 'saved-note', text: 'Saved on the server' } as Note;
  vi.mocked(fetchNotes).mockResolvedValue([note]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(QUERY_KEYS.notes('book'), []);
  const container = document.createElement('div');
  const root = createRoot(container);
  function Probe() {
    const { data } = useNotes('book');
    return <span>{data?.map((n) => n.text).join(',')}</span>;
  }
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(container.textContent).toBe(note.text);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});

it('reload replaces a fresh persisted event with its confirmed server title', async () => {
  const event = { id: 'event', title: 'Confirmed title' } as TimelineEvent;
  vi.mocked(listTimelineEvents).mockResolvedValue([event]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(QUERY_KEYS.timelineEvents('book'), [{ ...event, title: 'Old title' }]);
  const container = document.createElement('div');
  const root = createRoot(container);
  function Probe() {
    const { data } = useTimelineEvents('book');
    return <span>{data?.map((e) => e.title).join(',')}</span>;
  }
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(container.textContent).toBe(event.title);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});

it('the scene sheet is not seeded from the cache restored after the page appeared', async () => {
  await clearOfflineStore();
  vi.mocked(listDraftScenes).mockResolvedValue([{ id: 's1', content: '<p>On the server</p>' } as DraftScene]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  const root = createRoot(container);
  const seeds: string[] = [];
  function Probe() {
    const drafts = useDraftScenes('book');
    const checked = useCheckedOnOpen(drafts, 'book');
    // Редактор сцены засеивается первым «проверенным» списком и больше не перечитывает.
    if (checked && drafts.data) seeds.push(drafts.data[0].content);
    return null;
  }
  const render = (restoring: boolean) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <IsRestoringProvider value={restoring}><Probe /></IsRestoringProvider>
      </QueryClientProvider>,
    );
  });
  try {
    await render(true);
    // Persister кладёт в кэш сохранённый в браузере список уже после первого рендера.
    act(() => { client.setQueryData(QUERY_KEYS.draftScenes('book'), [{ id: 's1', content: '<p>Old</p>' }]); });
    await render(false);
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(seeds[0]).toBe('<p>On the server</p>');
    // Фоновое перечитывание не прячет уже открытый лист.
    seeds.length = 0;
    await act(async () => {
      void client.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes('book') });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(seeds.length).toBeGreaterThan(0);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});

it('a free scene loaded from the server keeps the text still waiting in the outbox', async () => {
  await clearOfflineStore();
  vi.mocked(listDraftScenes).mockResolvedValue([{ id: 's1', content: '<p>Sent</p>' } as DraftScene]);
  await upsertOutboxItem({
    id: 'draft:s1', kind: 'draft_update', entityId: 's1', bookId: 'book',
    patch: { content: '<p>Sent and typed</p>' }, baseUpdatedAt: 'v1', queuedAt: 1,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  const root = createRoot(container);
  function Probe() {
    const { data } = useDraftScenes('book');
    return <span>{data?.map((s) => s.content).join(',')}</span>;
  }
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(container.textContent).toBe('<p>Sent and typed</p>');
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});
