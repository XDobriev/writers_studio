// @vitest-environment jsdom
// L-17: карточка книги называет, что удалили главу, а не сцену.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../lib/offlinePreload', () => ({ preloadBookChaptersOffline: async () => {} }));

import { OfflineBookCard } from './OfflineBookCard';
import { recordOfflineConflict } from '../lib/offlineStore';

it('спасённый текст удалённой главы ведёт в сцену', async () => {
  await recordOfflineConflict({
    bookId: 'b1', kind: 'draft', deleted: 'chapter-elsewhere', chapterId: 's1',
    chapterTitle: 'Глава у реки', versionLabel: 'Глава у реки (спасённый текст)', createdAt: 1,
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(OfflineBookCard, { bookId: 'b1', chapters: [] })));
  });

  expect(host.textContent).toContain('Главу удалили в другом месте · ваш текст: Глава у реки (спасённый текст)');
  expect(host.querySelector('a')?.getAttribute('href')).toBe('/books/b1/editor?draft=s1');
  act(() => root.unmount());
});
