// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { clearOfflineStore } from './offlineStore';
import { createIndexedDbQueryPersister, flushPersistedQueryCache } from './queryPersister';

const snap = (tag: string): PersistedClient => ({
  timestamp: Date.now(),
  buster: tag,
  clientState: { mutations: [], queries: [] },
});

describe('queryPersister — быстрая перезагрузка после создания книги (B-27)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearOfflineStore();
  });

  it('первую запись после паузы пишет сразу (leading), а серию в пределах секунды сбрасывает через flushPersistedQueryCache', async () => {
    const persister = createIndexedDbQueryPersister();
    persister.persistClient(snap('first'));
    await vi.waitFor(async () => {
      expect((await persister.restoreClient())?.buster).toBe('first');
    });

    persister.persistClient(snap('second'));
    await flushPersistedQueryCache();
    expect((await persister.restoreClient())?.buster).toBe('second');
  });

  it('событие pagehide немедленно сбрасывает отложенный снимок без накопления слушателей', async () => {
    createIndexedDbQueryPersister();
    const persister = createIndexedDbQueryPersister();
    persister.persistClient(snap('a'));
    await vi.waitFor(async () => {
      expect((await persister.restoreClient())?.buster).toBe('a');
    });

    persister.persistClient(snap('b'));
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(async () => {
      expect((await persister.restoreClient())?.buster).toBe('b');
    });
  });

  it('без IndexedDB fallback в localStorage тоже поддерживает немедленный flush', async () => {
    const orig = globalThis.indexedDB;
    vi.stubGlobal('indexedDB', undefined);
    try {
      const persister = createIndexedDbQueryPersister();
      persister.persistClient(snap('ls-1'));
      expect((await persister.restoreClient())?.buster).toBe('ls-1');

      persister.persistClient(snap('ls-2'));
      await flushPersistedQueryCache();
      expect((await persister.restoreClient())?.buster).toBe('ls-2');
    } finally {
      vi.stubGlobal('indexedDB', orig);
    }
  });
});
