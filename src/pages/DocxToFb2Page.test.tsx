// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import DocxToFb2Page from './DocxToFb2Page';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

it('/docx-v-fb2: один H1, оба запроса в title, окно до рассказа', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(DocxToFb2Page))));
  expect([...host.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Word в FB2 и EPUB']);
  expect(document.title).toContain('DOCX в FB2 и EPUB');
  const story = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'FB2 или EPUB')!;
  expect(host.querySelector('.asheet')!.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const href of ['/', '/import-docx', '/avtorskiy-list']) expect(host.querySelector(`a[href="${href}"]`), href).not.toBeNull();
  act(() => root.unmount());
});

it('адрес известен всем спискам страниц, на него ведут лендинг и соседние страницы', () => {
  for (const file of [
    'src/App.tsx', 'scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt',
    'src/pages/Landing.tsx', 'src/components/PublicPage.tsx',
  ]) expect(read(file), file).toContain('/docx-v-fb2');
  // Маршрут, редирект с .html и карты Метрики во фрейме.
  expect(read('deploy/nginx.conf').match(/docx-v-fb2/g)).toHaveLength(3);
});
