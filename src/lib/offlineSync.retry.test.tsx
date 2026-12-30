// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Повтор отправки outbox, когда fetch оборвался, а navigator.onLine === true:
// события `online` не будет, поэтому повтор обязан прийти по таймеру.
const { updateNote, reorderNotes, sendChapterPatch, sendDraftPatch } = vi.hoisted(() => ({
  updateNote: vi.fn(), reorderNotes: vi.fn(), sendChapterPatch: vi.fn(), sendDraftPatch: vi.fn(),
}));
vi.mock('./supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } },
}));
vi.mock('./auth', () => ({
  useAuth: () => ({ session: { user: { id: 'u1' }, access_token: 't' }, isOfflineSession: false }),
}));
vi.mock('./notes', () => ({ createNote: vi.fn(), updateNote, deleteNote: vi.fn(), reorderNotes }));
vi.mock('./chapterSync', async (original) => ({ ...await original<object>(), sendChapterPatch, sendDraftPatch }));

import { NETWORK_RETRY_MIN_MS, useGlobalOfflineSync } from './offlineSync';
import { clearOfflineStore, listOutboxItems } from './offlineStore';
import { offlineChapters, offlineDrafts, offlineNotes } from './offlineEntities';

const fetchFailed = () => Object.assign(new Error('[notes] TypeError: Failed to fetch'), { code: '' });
const rlsError = () => Object.assign(new Error('row-level security'), { code: '42501' });

let root: Root | null = null;
function mountSync(): void {
  function Probe() {
    useGlobalOfflineSync();
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => { root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe))); });
}

const queueNoteEdit = () =>
  offlineNotes.queueUpdate('b1', 'n1', { patch: { kind: 'idea', text: 'Правка', custom_label: null, custom_color: null } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  await clearOfflineStore();
  updateNote.mockReset();
  reorderNotes.mockReset();
  sendChapterPatch.mockReset();
  sendDraftPatch.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
});

describe('useGlobalOfflineSync: повтор после сбоя сети', () => {
  it('fetch оборвался при живом navigator — правка уходит по таймеру, без события online', async () => {
    await queueNoteEdit();
    updateNote.mockRejectedValueOnce(fetchFailed()).mockResolvedValue({});
    mountSync();

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(updateNote).toHaveBeenCalledTimes(1);
    expect(await listOutboxItems('b1')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS + 500); });
    expect(updateNote).toHaveBeenCalledTimes(2);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('сервер не успел ответить — правка тоже уходит по таймеру', async () => {
    await queueNoteEdit();
    updateNote.mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })).mockResolvedValue({});
    mountSync();

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(await listOutboxItems('b1')).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS + 500); });
    expect(updateNote).toHaveBeenCalledTimes(2);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('настоящая ошибка сервера по таймеру не повторяется', async () => {
    await queueNoteEdit();
    updateNote.mockRejectedValue(rlsError());
    mountSync();

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(updateNote).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS * 4); });
    expect(updateNote).toHaveBeenCalledTimes(1);
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });

  it('пауза между повторами растёт', async () => {
    await queueNoteEdit();
    updateNote.mockRejectedValue(fetchFailed());
    mountSync();

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS + 500); });
    expect(updateNote).toHaveBeenCalledTimes(2);
    // Вторая пауза вдвое длиннее: через MIN ещё рано.
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS + 500); });
    expect(updateNote).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS); });
    expect(updateNote).toHaveBeenCalledTimes(3);
  });
});

// Между чтением и записью updated_at сдвинула чужая или прощальная (keepalive) запись: сервер ответил,
// сбоя нет, а правка осталась в очереди. Без таймера она ждала бы следующей правки, и экспорт отказывал.
describe('useGlobalOfflineSync: текст успели изменить, пока он отправлялся', () => {
  const patch = { content: '<p>Правка</p>', words: 1 };
  const row = { id: 'x1', updated_at: '2026-12-30T10:00:00Z' };

  it.each([
    ['глава', sendChapterPatch, () => offlineChapters.queueUpdate('b1', 'x1', { patch, baseUpdatedAt: 't0' }), { status: 'saved', meta: row, conflict: false }],
    ['свободная сцена', sendDraftPatch, () => offlineDrafts.queueUpdate('b1', 'x1', { patch, baseUpdatedAt: 't0' }), { status: 'saved', scene: row, copy: null }],
  ])('%s: первый повтор сразу', async (_name, send, queue, saved) => {
    await queue();
    send.mockResolvedValueOnce({ status: 'unsaved' }).mockResolvedValue(saved);
    mountSync();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('сервер каждый раз отвечает «не записано» — дальше паузы растут, а не запросы подряд', async () => {
    await offlineChapters.queueUpdate('b1', 'x1', { patch, baseUpdatedAt: 't0' });
    sendChapterPatch.mockResolvedValue({ status: 'unsaved' });
    mountSync();
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS); });
    expect(sendChapterPatch).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(NETWORK_RETRY_MIN_MS * 2 + 1_000); });
    expect(sendChapterPatch).toHaveBeenCalledTimes(3);
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });
});
