// @vitest-environment jsdom
// Что приложение знает о локальном хранилище: «нет», «открывается», «работает», «не пишет» (L-32).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearOfflineStore,
  completeOutboxItem,
  ensureOfflineStoreOwner,
  getCachedChapterContent,
  getOfflineStorageState,
  isOfflineStoragePersistent,
  keepDeleteForNextLaunch,
  listOutboxItems,
  queueOfflineDelete,
  resetOfflineStoreLaunchForTest,
  setOfflineMeta,
  upsertOutboxItem,
  type OutboxItem,
} from './offlineStore';

const item: OutboxItem = {
  id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
  patch: { content: '<p>текст</p>' }, baseUpdatedAt: 'v1', queuedAt: 1,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('состояние локального хранилища', () => {
  it('до первого открытия базы сохранение не обещано', () => {
    expect(getOfflineStorageState()).toBe('opening');
    expect(isOfflineStoragePersistent()).toBe(false);
  });

  it('база открылась и пишет', async () => {
    await getCachedChapterContent('c1');
    expect(getOfflineStorageState()).toBe('ready');
    expect(isOfflineStoragePersistent()).toBe(true);
  });

  it('правка очереди не записалась: успех другой записи этого не отменяет', async () => {
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'outbox') throw new Error('QuotaExceededError');
      return put.apply(this, args);
    });
    await upsertOutboxItem(item);
    expect(getOfflineStorageState()).toBe('failed');
    await setOfflineMeta('любая', 1);
    expect(getOfflineStorageState()).toBe('failed');

    vi.restoreAllMocks();
    await upsertOutboxItem(item);
    expect(getOfflineStorageState()).toBe('ready');
    await queueOfflineDelete({ id: item.id, kind: 'chapter_delete', entityId: 'c1', bookId: 'b1', queuedAt: 2 });
  });

  it('B-61: при рабочей IDB restoreKeptEditsRaw переносит удаление в IDB и очищает localStorage', async () => {
    await clearOfflineStore();
    await ensureOfflineStoreOwner('u1');
    keepDeleteForNextLaunch({
      id: 'chapter:c-ok', kind: 'chapter_delete', entityId: 'c-ok', bookId: 'b1', queuedAt: 1,
    });
    resetOfflineStoreLaunchForTest();
    await ensureOfflineStoreOwner('u1');

    expect(getOfflineStorageState()).toBe('ready');
    expect((await listOutboxItems('b1')).map((i) => i.entityId)).toContain('c-ok');
    expect(localStorage.getItem('as-draft:delete:chapter:c-ok')).toBeNull();
  });

  it('B-61: при сбое IDB в restoreKeptEditsRaw удаление падает в memOutbox, переводит хранилище в failed и держит localStorage до completeOutboxItem', async () => {
    await clearOfflineStore();
    await ensureOfflineStoreOwner('u1');
    keepDeleteForNextLaunch({
      id: 'chapter:c-fail', kind: 'chapter_delete', entityId: 'c-fail', bookId: 'b1', seen: ['<p>t</p>'], queuedAt: 1,
    });
    resetOfflineStoreLaunchForTest();

    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'outbox') throw new Error('QuotaExceededError');
      return put.apply(this, args);
    });
    await ensureOfflineStoreOwner('u1');

    expect(getOfflineStorageState()).toBe('failed');
    const items = await listOutboxItems('b1');
    const restored = items.find((i) => i.entityId === 'c-fail');
    expect(restored).toMatchObject({ kind: 'chapter_delete', entityId: 'c-fail', seen: ['<p>t</p>'] });
    expect(localStorage.getItem('as-draft:delete:chapter:c-fail')).not.toBeNull();

    vi.restoreAllMocks();
    await completeOutboxItem(restored!);
    expect(localStorage.getItem('as-draft:delete:chapter:c-fail')).toBeNull();
  });

  it('IndexedDB нет вовсе', () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(getOfflineStorageState()).toBe('absent');
    expect(isOfflineStoragePersistent()).toBe(false);
  });
});
