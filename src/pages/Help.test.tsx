// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Help from './Help';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(Help))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('/help', () => {
  it('каждая строка оглавления ведёт к своему ответу', () => {
    const links = [...host.querySelectorAll<HTMLAnchorElement>('nav a')];
    expect(links.length).toBeGreaterThanOrEqual(6);
    for (const link of links) {
      const target = host.querySelector(link.getAttribute('href')!);
      expect(target?.querySelector('h2')?.textContent).toBe(link.textContent);
    }
  });

  it('ссылка на один ответ открывает его, а не верх страницы', () => {
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) { scrolled.push(this.id); };
    window.history.replaceState(null, '', '/help#export');
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(MemoryRouter, null, createElement(Help))));
    window.history.replaceState(null, '', '/');
    expect(scrolled).toEqual(['export']);
  });

  it('про офлайн называет те же статусы, что карточка книги (B-78)', () => {
    const card = readFileSync(resolve('src/components/OfflineBookCard.tsx'), 'utf8');
    const answer = document.getElementById('offline')!.textContent!;
    for (const label of ['Скачать для офлайна', 'Доступна офлайн', 'Офлайн-доступ не работает']) {
      expect(card).toContain(`'${label}'`);
      expect(answer).toContain(label);
    }
    expect(answer).toContain('не закрывайте вкладку');
  });

  it('даёт почту поддержки и личные сообщения канала, а не сам канал: в нём писать нельзя', () => {
    expect(host.querySelector('a[href="https://t.me/avtorstudio_app?direct"]')).not.toBeNull();
    expect(host.querySelector('a[href="mailto:support@avtorstudio.com"]')).not.toBeNull();
  });

  it('после последнего ответа есть выход: листать обратно к логотипу не нужно', () => {
    const exit = host.querySelector('main')!.lastElementChild!;
    expect([exit.textContent, exit.getAttribute('href'), exit.className]).toEqual(['← На главную', '/', 'tap-area']);
  });

  it('известна всем спискам публичных страниц', () => {
    for (const file of ['scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt', 'src/pages/Landing.tsx', 'src/components/AccountMenu.tsx']) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).toContain('/help');
    }
  });
});
