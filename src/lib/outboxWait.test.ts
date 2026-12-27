import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboxItem } from './offlineStore';

const h = vi.hoisted(() => ({ items: [] as { id: string }[], offline: false }));
vi.mock('./offlineStore', () => ({ listOutboxItems: async () => h.items }));
vi.mock('./useOnlineStatus', () => ({ isNavigatorOffline: () => h.offline }));

import { waitForOutbox } from './outboxWait';

const wait = () => {
  const done = vi.fn<(left: OutboxItem[]) => void>();
  void waitForOutbox('b', (item) => item.id !== 'чужая').then(done);
  return done;
};

describe('waitForOutbox', () => {
  beforeEach(() => { vi.useFakeTimers(); h.items = [{ id: 'правка' }, { id: 'чужая' }]; h.offline = false; });
  afterEach(() => { vi.useRealTimers(); });

  it('ждёт, пока нужная запись уйдёт, а на остальные не смотрит', async () => {
    const done = wait();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).not.toHaveBeenCalled();
    h.items = [{ id: 'чужая' }];
    await vi.advanceTimersByTimeAsync(300);
    expect(done).toHaveBeenCalledWith([]);
  });

  it('не ждёт бесконечно: отдаёт то, что не ушло', async () => {
    const done = wait();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(done).toHaveBeenCalledWith([{ id: 'правка' }]);
  });

  it('без сети отвечает сразу, а пропала во время ожидания — не дожидается срока', async () => {
    h.offline = true;
    const now = wait();
    await vi.advanceTimersByTimeAsync(0);
    expect(now).toHaveBeenCalledWith([{ id: 'правка' }]);

    h.offline = false;
    const later = wait();
    await vi.advanceTimersByTimeAsync(500);
    expect(later).not.toHaveBeenCalled();
    h.offline = true;
    await vi.advanceTimersByTimeAsync(300);
    expect(later).toHaveBeenCalledWith([{ id: 'правка' }]);
  });
});
