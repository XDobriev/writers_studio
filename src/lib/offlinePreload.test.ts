// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { clearOfflineStore, getCachedChapterContent } from './offlineStore';
import type { ChapterMeta } from './chapters';

// Выход (в этой или другой вкладке), пока ответ с текстами ещё в пути.
vi.mock('./chapters', () => ({
  listChaptersContentByIds: async () => {
    await clearOfflineStore();
    return [{ id: 'c1', content: '<p>текст</p>', updated_at: 't1' }];
  },
}));

import { preloadBookChaptersOffline } from './offlinePreload';

describe('preloadBookChaptersOffline', () => {
  it('не записывает тексты, пришедшие после стирания устройства', async () => {
    await preloadBookChaptersOffline('b1', [{ id: 'c1', updated_at: 't1' } as ChapterMeta]);
    expect(await getCachedChapterContent('c1')).toBeNull();
  });
});
