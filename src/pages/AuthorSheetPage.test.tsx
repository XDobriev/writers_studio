// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AuthorSheetPage from './AuthorSheetPage';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(AuthorSheetPage))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('/avtorskiy-list', () => {
  it('один H1, title с запросом и ссылки на демо, импорт и связи', () => {
    expect([...host.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Калькулятор авторских листов']);
    expect(document.title).toContain('Калькулятор авторских листов');
    for (const href of ['/', '/demo', '/import-docx', '/svyazi-personazhey']) {
      expect(host.querySelector(`a[href="${href}"]`), href).not.toBeNull();
    }
  });

  it('калькулятор стоит до рассказа о студии', () => {
    const calculator = host.querySelector('.asheet')!;
    const story = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Это окно и есть студия')!;
    expect(calculator.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('увеличенная зона касания названия книги — только у ссылки в меню: в калькуляторе она накрывала подпись под названием', () => {
    const grown = read('src/styles/design-system.css').match(/^.*\.sb-book-title \{[^}]*margin-bottom: -.*$/gm) ?? [];
    expect(grown.map((rule) => rule.trim().split(' ')[0])).toEqual(['a.sb-book-title']);
  });

  it('в таблице верный пересчёт', () => {
    const row = [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent!.replace(/\u00a0/g, ' ')));
    expect(row).toEqual([['1', '40 000', '22'], ['5', '200 000', '111'], ['10', '400 000', '222'], ['15', '600 000', '333']]);
  });

  it('адрес известен карте сайта, пререндеру, первому кадру и llms.txt; с лендинга на него есть ссылка', () => {
    for (const file of ['scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt', 'src/pages/Landing.tsx']) {
      expect(read(file), file).toContain('/avtorskiy-list');
    }
  });
});
