// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import NameGeneratorPage from './NameGeneratorPage';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

it('/generator-imen: один H1, запрос в title, ссылки на анкету и демо', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(NameGeneratorPage))));
  expect([...host.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Генератор имён для героев книги']);
  expect(document.title).toContain('Генератор имён для персонажей');
  for (const href of ['/', '/anketa-personazha', '/demo?view=characters']) expect(host.querySelector(`a[href="${href}"]`), href).not.toBeNull();
  act(() => root.unmount());
});

it('адрес известен всем спискам страниц, на него ведут лендинг и соседние страницы', () => {
  for (const file of [
    'src/App.tsx', 'scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt',
    'src/pages/Landing.tsx', 'src/pages/CharacterSheetPage.tsx', 'src/pages/AuthorSheetPage.tsx', 'src/pages/WritingAppsPage.tsx',
  ]) expect(read(file), file).toContain('/generator-imen');
  expect(read('deploy/nginx.conf').match(/generator-imen/g)).toHaveLength(2);
});
