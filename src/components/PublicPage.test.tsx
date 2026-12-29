// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
const auth = vi.hoisted(() => ({ session: null as object | null }));
vi.mock('../lib/auth', () => ({ useAuth: () => auth }));

// Публичные страницы собраны из одного каркаса: раньше две из семи выглядели отдельно от остальных.
const PAGES: Record<string, () => Promise<{ default: ComponentType }>> = {
  '/avtorskiy-list': () => import('../pages/AuthorSheetPage'),
  '/docx-v-fb2': () => import('../pages/DocxToFb2Page'),
  '/import-docx': () => import('../pages/ImportDocxPage'),
  '/anketa-personazha': () => import('../pages/CharacterSheetPage'),
  '/generator-imen': () => import('../pages/NameGeneratorPage'),
  '/svyazi-personazhey': () => import('../pages/CharacterLinksPage'),
  '/programmy-dlya-pisateley': () => import('../pages/WritingAppsPage'),
};

let root: Root | null = null;
let host: HTMLDivElement;

afterEach(() => { act(() => root?.unmount()); root = null; host.remove(); auth.session = null; });

describe('каркас публичных страниц', () => {
  it.each(Object.keys(PAGES))('%s: общая шапка, один заголовок, ссылки на остальные страницы', async (path) => {
    const { default: Page } = await PAGES[path]();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => root!.render(createElement(MemoryRouter, null, createElement(Page))));

    expect(host.querySelectorAll('h1')).toHaveLength(1);
    // Заголовок открывает страницу: надписи над ним нет.
    expect(host.querySelector('main')!.firstElementChild!.tagName).toBe('H1');
    expect(host.querySelector('header .btn--primary')).toBeNull();
    const links = [...host.querySelectorAll('.asheet-page__links a')].map((a) => a.getAttribute('href'));
    expect(links.sort()).toEqual(Object.keys(PAGES).filter((p) => p !== path).sort());
  }, 20_000); // страница грузится целиком: под полной нагрузкой пяти секунд мало

  it.each([false, true])('вошедшего шапка ведёт к полке, гостя — к регистрации (страница о студии, с демо: %s)', async (demo) => {
    const { PublicPage } = await import('./PublicPage');
    const buttons = async (session: object | null) => {
      auth.session = session;
      await act(async () => root!.render(createElement(MemoryRouter, null,
        createElement(PublicPage, { path: '/changelog', title: 'Т', lead: 'Л', demo, children: null }))));
      return [...host.querySelectorAll('header .btn')].map((a) => `${a.textContent} ${a.getAttribute('href')}`);
    };
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);

    expect(await buttons(null)).toEqual([
      ...(demo ? ['Демо /demo'] : []), 'Начать бесплатно /login?tab=signup',
    ]);
    expect(await buttons({ user: {} })).toEqual(['К полке /books']);
  });
});
