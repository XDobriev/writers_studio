// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';

// L-18: «что форма показывала до правки» должно доехать от поля ввода до сервера —
// через debounce, повтор и офлайн-очередь. Само правило копии — в foreignText.test.ts.
const net = vi.hoisted(() => ({
  updateCharacter: vi.fn(async (id: string) => ({ id })),
  updateTimelineEvent: vi.fn(async (id: string) => ({ id })),
  updateNote: vi.fn(async (id: string) => ({ id })),
}));

vi.mock('./supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } },
  storagePathFromPublicUrl: () => null,
}));
vi.mock('./characters', () => ({ createCharacter: vi.fn(), deleteCharacter: vi.fn(), updateCharacter: net.updateCharacter }));
vi.mock('./timeline', () => ({
  createTimelineEvent: vi.fn(),
  deleteTimelineEvent: vi.fn(),
  updateTimelineEvent: net.updateTimelineEvent,
  TYPE_COLORS: { plot: 'red' },
  TYPE_LABELS: { plot: 'Сюжет', character: 'Персонаж', world: 'Мир', other: 'Другое' },
}));
vi.mock('./notes', () => ({ createNote: vi.fn(), deleteNote: vi.fn(), reorderNotes: vi.fn(), updateNote: net.updateNote }));

import { useDebouncedSave } from './useDebouncedSave';
import { charactersMutations, notesMutations, timelineMutations } from './offlineAdapters';
import { replayOutboxItem } from './offlineSync';
import { clearOfflineStore, completeOutboxItem, listOutboxItems } from './offlineStore';
import { offlineCharacters, offlineTimeline } from './offlineEntities';
import { TimelineEventCard } from '../components/TimelineEventCard';

const env = () => ({ queryClient: new QueryClient(), bookId: 'b1' });
const ctx = () => ({ userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() });
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
const items = () => listOutboxItems('b1');

beforeEach(async () => {
  await clearOfflineStore();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('debounce', () => {
  type Patch = { description: string };
  async function mount(onFlush: (id: string, patch: Patch, seen?: Record<string, string>) => Promise<void>) {
    let schedule!: (id: string, patch: Patch, seen?: Record<string, string>) => void;
    function Harness() {
      schedule = useDebouncedSave<Patch>(onFlush).scheduleSave;
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(Harness)); });
    return { root, type: (from: string, to: string) => act(() => schedule('l1', { description: to }, { description: from })) };
  }

  it('уходит последний текст и то, что было до первой несохранённой правки', async () => {
    vi.useFakeTimers();
    const onFlush = vi.fn(async () => {});
    const { root, type } = await mount(onFlush);
    type('Было', 'Было а');
    type('Было а', 'Было аб');

    await act(async () => { await vi.advanceTimersByTimeAsync(700); });

    expect(onFlush).toHaveBeenCalledWith('l1', { description: 'Было аб' }, { description: 'Было' });
    await act(async () => { root.unmount(); });
  });

  it('повтор после ошибки сохраняет первую точку отсчёта', async () => {
    vi.useFakeTimers();
    const onFlush = vi.fn<(id: string, patch: Patch, seen?: Record<string, string>) => Promise<void>>()
      .mockRejectedValueOnce(new Error('сбой'))
      .mockResolvedValue(undefined);
    const { root, type } = await mount(onFlush);
    type('Было', 'Было а');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    type('Было а', 'Было аб');

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });

    expect(onFlush).toHaveBeenLastCalledWith('l1', { description: 'Было аб' }, { description: 'Было' });
    await act(async () => { root.unmount(); });
  });
});

describe('запись и офлайн-очередь', () => {
  it('онлайн: точка отсчёта уходит вместе с патчем', async () => {
    await charactersMutations.update(env(), 'ch1', { appearance: 'Стало' }, { seen: { appearance: 'Было' } });
    expect(net.updateCharacter).toHaveBeenCalledWith('ch1', { appearance: 'Стало' }, { appearance: 'Было' });

    await timelineMutations.update(env(), 'e1', { description: 'Стало' }, { seen: { description: 'Было' } });
    expect(net.updateTimelineEvent).toHaveBeenCalledWith('e1', { description: 'Стало' }, { description: 'Было' });

    await notesMutations.update(env(), 'n1', { kind: 'idea', text: 'Стало' }, { seen: { text: 'Было' } });
    expect(net.updateNote).toHaveBeenCalledWith('n1', 'idea', 'Стало', undefined, undefined, { text: 'Было' });
  });

  it('офлайн: две правки склеиваются, точка отсчёта остаётся от первой и уходит при отправке', async () => {
    offline();
    await charactersMutations.update(env(), 'ch1', { appearance: 'Раз' }, { seen: { appearance: 'Было' } });
    await charactersMutations.update(env(), 'ch1', { appearance: 'Два' }, { seen: { appearance: 'Раз' } });

    const [item] = await items();
    await replayOutboxItem(item, ctx());

    expect(net.updateCharacter).toHaveBeenCalledWith('ch1', { appearance: 'Два' }, { appearance: 'Было' });
  });

  it('офлайн: заметка и событие', async () => {
    offline();
    await notesMutations.update(env(), 'n1', { kind: 'idea', text: 'Стало' }, { seen: { text: 'Было' } });
    await timelineMutations.update(env(), 'e1', { description: 'Стало' }, { seen: { description: 'Было' } });

    for (const item of await items()) await replayOutboxItem(item, ctx());

    expect(net.updateNote).toHaveBeenCalledWith('n1', 'idea', 'Стало', undefined, undefined, { text: 'Было' });
    expect(net.updateTimelineEvent).toHaveBeenCalledWith('e1', { description: 'Стало' }, { description: 'Было' });
  });

  it('дописали, пока шла отправка: отправленный текст становится точкой отсчёта', async () => {
    offline();
    await charactersMutations.update(env(), 'ch1', { appearance: 'Раз' }, { seen: { appearance: 'Было' } });
    const [sent] = await items();
    await charactersMutations.update(env(), 'ch1', { appearance: 'Два' }, { seen: { appearance: 'Раз' } });

    await completeOutboxItem(sent);

    expect(await items()).toMatchObject([{ patch: { appearance: 'Два' }, seen: { appearance: 'Раз' } }]);
  });

  it('дописали, пока шло создание: созданный текст не считается чужим', async () => {
    await offlineTimeline.queueCreate('b1', { id: 'e1', era: '', title: 'T', description: 'Раз', type: 'plot', chapter_id: null, character_ids: [], location_id: null, position: 0 });
    const [sent] = await items();
    await offlineTimeline.queueUpdate('b1', 'e1', { patch: { description: 'Два' } });

    await completeOutboxItem(sent);

    expect(await items()).toMatchObject([{ kind: 'timeline_update', seen: { description: 'Раз' } }]);
  });

  it('то же для персонажа', async () => {
    await offlineCharacters.queueCreate('b1', {
      id: 'ch1', name: 'Анна', role: 'minor', position: 0, age: null, quote: '', appearance: 'Раз', personality: '',
      interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '', avatar_url: null, aliases: [],
    });
    const [sent] = await items();
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { appearance: 'Два' } });

    await completeOutboxItem(sent);

    expect(await items()).toMatchObject([{ kind: 'character_update', seen: { appearance: 'Раз' } }]);
  });
});

describe('карточка события', () => {
  it('отдаёт с правкой описание, которое показывала до неё', async () => {
    vi.useFakeTimers();
    const onUpdate = vi.fn(async () => {});
    const box = document.createElement('div');
    const root = createRoot(box);
    const event = { id: 'e1', book_id: 'b1', era: '', title: 'T', description: 'Было', type: 'plot' as const, chapter_id: null, character_ids: [], location_id: null, position: 0, user_id: 'u1', created_at: '', updated_at: '' };
    await act(async () => {
      root.render(createElement(TimelineEventCard, { event, chapters: [], people: [], places: [], onUpdate, onDelete: () => {} }));
    });
    const area = box.querySelector('textarea')!;
    const type = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    type('Было а');
    type('Было аб');

    await act(async () => { await vi.advanceTimersByTimeAsync(700); });

    expect(onUpdate).toHaveBeenCalledWith({ description: 'Было аб' }, { description: 'Было' });
    await act(async () => { root.unmount(); });
  });
});
