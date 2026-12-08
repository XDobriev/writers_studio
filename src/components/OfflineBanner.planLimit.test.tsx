// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Запись сверх лимита Free, созданная офлайн: сервер её не примет, и автор должен это видеть.
const { createCharacter, createTimelineEvent } = vi.hoisted(() => ({
  createCharacter: vi.fn(),
  createTimelineEvent: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } },
}));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ session: { user: { id: 'u1' }, access_token: 't' }, isOfflineSession: false }),
}));
vi.mock('../lib/characters', () => ({ createCharacter, updateCharacter: vi.fn(), deleteCharacter: vi.fn() }));
vi.mock('../lib/timeline', () => ({
  createTimelineEvent, updateTimelineEvent: vi.fn(), deleteTimelineEvent: vi.fn(), reorderTimelineEvents: vi.fn(),
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan: null }) }));
vi.mock('./UpgradePrompt', () => ({
  UpgradePrompt: ({ feature, onTrialActivated }: { feature: string; onTrialActivated: () => void }) =>
    createElement('button', { onClick: onTrialActivated }, `включить триал: ${feature}`),
}));

import { OfflineBanner } from './OfflineBanner';
import { OfflineBookCard } from './OfflineBookCard';
import { useGlobalOfflineSync } from '../lib/offlineSync';
import { clearOfflineStore, listOutboxItems } from '../lib/offlineStore';
import { offlineCharacters, offlineTimeline } from '../lib/offlineEntities';

const planLimit = () => Object.assign(new Error('[characters] plan_limit'), { code: 'P0001' });

let root: Root | null = null;
let host: HTMLDivElement;

function Probe() {
  useGlobalOfflineSync();
  return null;
}

async function mount() {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    root!.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(Fragment, null, createElement(Probe), createElement(OfflineBanner),
        createElement(OfflineBookCard, { bookId: 'b1', chapters: [] }))));
  });
  await tick();
}

const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
const text = () => document.body.textContent ?? '';
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`нет кнопки «${label}»: ${text()}`);
  act(() => button.click());
  await tick();
}

const queueCharacter = () => offlineCharacters.queueCreate('b1', {
  id: 'c1', name: 'Офлайновый', position: 3,
} as Parameters<typeof offlineCharacters.queueCreate>[1]);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  await clearOfflineStore();
  createCharacter.mockReset();
  createTimelineEvent.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.useRealTimers();
});

describe('OfflineBanner: запись сверх лимита', () => {
  it('называет запись и причину вместо вечной «Синхронизации», удаляет по подтверждению', async () => {
    await queueCharacter();
    createCharacter.mockRejectedValue(planLimit());
    await mount();

    expect(text()).toContain('Персонаж «Офлайновый» не отправлен: лимит бесплатного тарифа');
    expect(text()).not.toContain('Синхронизация');
    expect(text()).toContain('1 не отправлено: лимит тарифа'); // карточка книги
    expect(text()).not.toContain('ждёт сети');

    await click('Удалить');
    expect(await listOutboxItems()).toHaveLength(1); // до подтверждения запись цела
    await click('Удалить');

    expect(await listOutboxItems()).toHaveLength(0);
    expect(text()).not.toContain('не отправлен');
  });

  it('после включения Pro запись уходит без перезагрузки', async () => {
    await offlineTimeline.queueCreate('b1', {
      id: 'e1', title: 'Битва', position: 10, chapter_id: null,
    } as Parameters<typeof offlineTimeline.queueCreate>[1]);
    createTimelineEvent.mockRejectedValueOnce(planLimit()).mockResolvedValue({});
    await mount();
    expect(text()).toContain('Событие «Битва» не отправлено');

    await click('Расширить лимит');
    await click('включить триал: timeline');

    expect(createTimelineEvent).toHaveBeenCalledTimes(2);
    expect(await listOutboxItems()).toHaveLength(0);
    expect(text()).not.toContain('не отправлено');
  });

  it('другая ошибка сервера баннер не меняет', async () => {
    await queueCharacter();
    createCharacter.mockRejectedValue(Object.assign(new Error('row-level security'), { code: '42501' }));
    await mount();

    expect(text()).toContain('Синхронизация офлайн-правок (1)');
    expect(text()).not.toContain('лимит');
  });
});
