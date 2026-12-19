// @vitest-environment jsdom
// Над рукописью нижняя плашка статуса не появляется: состояние показывает сама страница.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan: null }) }));
vi.mock('./UpgradeModal', () => ({ UpgradeModal: () => null }));

import { OfflineBanner } from './OfflineBanner';
import { registerActiveAutosaveBook } from '../lib/offlineSync';
import { clearOfflineStore, upsertOutboxItem } from '../lib/offlineStore';

let root: Root | null = null;
let host: HTMLDivElement;

const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function mount(path: string) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    root!.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: [path] }, createElement(OfflineBanner))));
  });
  await settle();
}

const queueChapter = () => act(async () => {
  await upsertOutboxItem({
    id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
    patch: { content: '<p>Текст</p>' }, baseUpdatedAt: 'v1', queuedAt: 1,
  });
});

beforeEach(async () => {
  await clearOfflineStore();
  setOnline(true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  setOnline(true);
});

describe('OfflineBanner на страницах рукописи', () => {
  it.each(['/books/b1/editor', '/books/b1/focus', '/books/b1/split'])('%s: о синхронизации не пишет', async (path) => {
    await mount(path);
    await queueChapter();
    await settle();
    expect(host.textContent).not.toContain('Синхронизация');
  });

  it.each(['/books/b1/editor', '/books/b1/focus', '/books/b1/split'])('%s: об офлайне не пишет', async (path) => {
    setOnline(false);
    await mount(path);
    await queueChapter();
    await settle();
    expect(host.textContent).not.toContain('Офлайн');
  });

  it('на остальных страницах книги плашка остаётся', async () => {
    await mount('/books/b1/outline');
    await queueChapter();
    await settle();
    expect(host.textContent).toContain('Синхронизация офлайн-правок (1)');
  });

  it('ушли из редактора, а он ещё досылает главу: это не «офлайн-правки»', async () => {
    const release = registerActiveAutosaveBook('b1');
    await mount('/books/b1');
    await queueChapter();
    await settle();
    expect(host.textContent).not.toContain('Синхронизация');

    // Редактор отпустил книгу, а запись осталась: теперь её досылает фоновая очередь.
    act(() => release());
    await settle();
    expect(host.textContent).toContain('Синхронизация офлайн-правок (1)');
  });
});
