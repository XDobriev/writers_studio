// @vitest-environment jsdom
// Правка события повторяется сама: когда запись прошла, «не удалось» больше не должно висеть.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TimelineEvent } from './timeline';

const repo = vi.hoisted(() => ({ createTimelineEvent: vi.fn(), updateTimelineEvent: vi.fn(), reorderTimelineEvents: vi.fn(), deleteTimelineEvent: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: async () => {} }));
vi.mock('./timeline', async (original) => ({ ...(await original<object>()), ...repo }));

import { TIMELINE_FAILURE, useTimelineMutations } from './useTimelineMutations';
import { useErrorState } from './useErrorState';
import { clearOfflineStore } from './offlineStore';
import { QUERY_KEYS } from './queries';

const refused = Object.assign(new Error('timeout'), { code: '57014' });
const events = [{ id: 'e1', title: 'Начало', position: 0 }, { id: 'e2', title: 'Финал', position: 1 }] as TimelineEvent[];
const setError = vi.fn();
let shown: string | null;
let pageError: ReturnType<typeof useErrorState>['setError'];
let api: ReturnType<typeof useTimelineMutations>;
let root: Root;

beforeEach(async () => {
  await clearOfflineStore();
  vi.resetAllMocks();
  const qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.timelineEvents('b1'), events);
  function Harness() {
    const state = useErrorState();
    shown = state.error;
    pageError = state.setError;
    api = useTimelineMutations({ bookId: 'b1', userId: 'u1', setError: (m, source) => { setError(m); state.setError(m, source); }, clearFailure: state.clearFailure });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
});
afterEach(() => act(() => root.unmount()));

it('правка: повтор тоже не прошёл — сообщение на месте, прошёл — снято', async () => {
  repo.updateTimelineEvent.mockRejectedValue(refused);
  const save = () => act(async () => { await api.updateEvent('e1', { title: 'Рассвет' }).catch(() => {}); });
  await save();
  await save();
  expect(setError).toHaveBeenCalledTimes(2);
  expect(shown).not.toBeNull();
  repo.updateTimelineEvent.mockResolvedValue({ ...events[0], title: 'Рассвет' });
  await save();
  expect(shown).toBeNull();
});

it('событие не удалилось, а рядом записалась правка: о каждом сбое говорит его сообщение', async () => {
  act(() => pageError('Событие не удалено', TIMELINE_FAILURE.remove('e2')));
  repo.updateTimelineEvent.mockResolvedValue({ ...events[0], title: 'Рассвет' });
  await act(async () => { await api.updateEvent('e1', { title: 'Рассвет' }); });
  expect(shown).toBe('Событие не удалено');
  repo.deleteTimelineEvent.mockResolvedValue(undefined);
  await act(async () => { await api.removeEvent('e2'); });
  expect(shown).toBeNull();
});

it.each([
  ['новое событие', TIMELINE_FAILURE.create, repo.createTimelineEvent, () => api.createEvent(2)],
  ['порядок', TIMELINE_FAILURE.order, repo.reorderTimelineEvents, () => api.reorderEvents([{ ...events[1], position: 0 }, { ...events[0], position: 1 }], events)],
])('%s: удачная запись снимает сообщение', async (_, source, call, attempt) => {
  act(() => pageError('Не вышло', source));
  call.mockResolvedValue({ ...events[0], id: 'e3' });
  await act(async () => { await attempt(); });
  expect(call).toHaveBeenCalledTimes(1);
  expect(shown).toBeNull();
});
