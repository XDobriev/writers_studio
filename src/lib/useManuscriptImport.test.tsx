// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const chapters = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('./books', () => ({
  createBook: vi.fn(() => Promise.resolve({ id: 'b1', title: 'Роман' })),
  updateBook: vi.fn(() => Promise.resolve()),
  deleteBook: vi.fn(() => Promise.resolve()),
}));
vi.mock('./chapters', () => ({ createChaptersBulk: chapters.create }));
vi.mock('./chapterImages', () => ({
  uploadImportedImages: (_u: string, _b: string, htmls: string[]) => Promise.resolve({ htmls, skipped: 2 }),
}));

import { readImportNotice } from './importNotice';
import { useManuscriptImport } from './useManuscriptImport';

let imp: ReturnType<typeof useManuscriptImport>;
let path = '';
function Probe() {
  imp = useManuscriptImport({ userId: 'u1', isPro: false, cover: 'c', onNeedUpgrade: () => {} });
  const { pathname, search } = useLocation();
  path = pathname + search;
  return null;
}

it('после импорта открывается экран «главы и герои», а сообщение о картинках ждёт в редакторе', async () => {
  chapters.create.mockResolvedValue([{ id: 'c1' }]);
  const root = createRoot(document.createElement('div'));
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/books']}><Probe /></MemoryRouter></QueryClientProvider>,
  ));
  const file = new File(['Глава 1\n\nШёл дождь.\n\nГлава 2\n\nДождь кончился.'], 'роман.txt', { type: 'text/plain' });
  await act(async () => { await imp.loadFile(file); });
  expect(imp.state.kind).toBe('preview');
  await act(async () => { await imp.create(); });
  expect(path).toBe('/books/b1/found-heroes');
  expect(readImportNotice('b1')).toBeTruthy();
  act(() => root.unmount());
});
