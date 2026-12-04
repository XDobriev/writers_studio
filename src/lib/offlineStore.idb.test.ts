// @vitest-environment jsdom
// Тот же набор, что offlineStore.test.ts, но поверх IndexedDB (fake-indexeddb), а не
// памяти: проверяет адаптер decideInIndexedDb и транзакции, которые jsdom сам не даёт.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';

vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  listChaptersContentByIds: vi.fn(),
}));

import { hasIndexedDb } from './offlineStore';

describe('offlineStore поверх IndexedDB', () => {
  it('в этом прогоне хранилище — IndexedDB, а не память', () => {
    expect(hasIndexedDb()).toBe(true);
  });
});

await import('./offlineStore.test');
