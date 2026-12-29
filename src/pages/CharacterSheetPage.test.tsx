// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
vi.mock('../lib/supabase', () => ({ supabase: {} }));
import CharacterSheetPage from './CharacterSheetPage';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(CharacterSheetPage))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('/anketa-personazha', () => {
  it('один H1, title с запросом, ссылки на демо, связи, калькулятор и импорт', () => {
    expect([...host.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Анкета персонажа']);
    expect(document.title).toContain('Анкета персонажа');
    for (const href of ['/', '/demo?view=characters', '/svyazi-personazhey', '/avtorskiy-list', '/import-docx']) {
      expect(host.querySelector(`a[href="${href}"]`), href).not.toBeNull();
    }
  });

  it('анкета стоит до рассказа, а пример заполнен по всем полям', () => {
    const story = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Это карточка из студии')!;
    expect(host.querySelector('.hq')!.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...host.querySelectorAll('.hq-example dd')].filter((d) => d.textContent)).toHaveLength(8);
  });

  it('адрес известен карте сайта, пререндеру, первому кадру и llms.txt; ссылки есть с лендинга и соседних страниц', () => {
    for (const file of [
      'scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt',
      'src/pages/Landing.tsx', 'src/components/PublicPage.tsx',
    ]) {
      expect(read(file), file).toContain('/anketa-personazha');
    }
  });
});
