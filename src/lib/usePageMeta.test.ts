// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { usePageMeta } from './usePageMeta';

function MetaProbe(props: Parameters<typeof usePageMeta>[0]) {
  usePageMeta(props);
  return null;
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  document.head.innerHTML = `
    <title>Исходный заголовок</title>
    <meta name="description" content="Исходное описание" />
    <link rel="canonical" href="https://avtorstudio.com/" />
    <meta property="og:title" content="Исходный OG" />
    <meta property="og:description" content="Исходное OG описание" />
    <meta property="og:url" content="https://avtorstudio.com/" />
    <meta name="twitter:title" content="Исходный TW" />
    <meta name="twitter:description" content="Исходное TW описание" />
  `;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.head.innerHTML = '';
});

describe('usePageMeta', () => {
  it('обновляет canonical без завершающего слэша, title и соц-мета и восстанавливает при размонтировании', () => {
    act(() => {
      root.render(
        createElement(MetaProbe, {
          title: 'Тарифы — Авторская студия',
          description: 'Тарифные планы Free, Pro и Lifetime.',
          path: '/offer',
        }),
      );
    });

    expect(document.title).toBe('Тарифы — Авторская студия');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://avtorstudio.com/offer');
    expect(document.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://avtorstudio.com/offer');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Тарифные планы Free, Pro и Lifetime.');
    expect(document.querySelector('meta[name="robots"]')).toBeNull();

    act(() => {
      root.unmount();
    });

    expect(document.title).toBe('Исходный заголовок');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://avtorstudio.com/');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Исходное описание');
  });

  it('preview задаёт тексты превью ссылки отдельно от заголовка вкладки и описания для поиска', () => {
    act(() => {
      root.render(
        createElement(MetaProbe, {
          title: 'Заголовок вкладки',
          description: 'Описание для поиска.',
          path: '/',
          preview: { title: 'Заголовок превью', description: 'Описание превью.' },
        }),
      );
    });

    const content = (sel: string) => document.querySelector(sel)?.getAttribute('content');
    expect(document.title).toBe('Заголовок вкладки');
    expect(content('meta[name="description"]')).toBe('Описание для поиска.');
    expect(content('meta[property="og:title"]')).toBe('Заголовок превью');
    expect(content('meta[property="og:description"]')).toBe('Описание превью.');
    expect(content('meta[name="twitter:title"]')).toBe('Заголовок превью');
    expect(content('meta[name="twitter:description"]')).toBe('Описание превью.');
  });

  it('добавляет meta robots noindex,nofollow при noindex=true и удаляет после размонтирования', () => {
    act(() => {
      root.render(
        createElement(MetaProbe, {
          title: 'Вход — Авторская студия',
          description: 'Авторизация.',
          path: '/login',
          noindex: true,
        }),
      );
    });

    const robots = document.querySelector('meta[name="robots"]');
    expect(robots?.getAttribute('content')).toBe('noindex,nofollow');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://avtorstudio.com/login');

    act(() => {
      root.unmount();
    });

    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });
});


// B-27: переход между страницами с мета — новая страница успевает смонтироваться, пока прежняя
// ещё не размонтирована. Исходные значения тогда нельзя брать «на момент монтирования»:
// после выхода остались бы заголовок и canonical прежней страницы.
describe('usePageMeta: страницы сменяют друг друга с перекрытием', () => {
  it('после ухода с обеих страниц возвращается исходный заголовок и мета, а не мета первой страницы', () => {
    const first = document.createElement('div');
    const second = document.createElement('div');
    const rootA = createRoot(first);
    const rootB = createRoot(second);

    act(() => {
      rootA.render(createElement(MetaProbe, { title: 'Демо — Авторская студия', description: 'Демо.', path: '/demo', noindex: true }));
    });
    // «Вход» монтируется раньше, чем «Демо» уходит.
    act(() => {
      rootB.render(createElement(MetaProbe, { title: 'Вход — Авторская студия', description: 'Вход.', path: '/login', noindex: true }));
    });
    act(() => rootA.unmount());
    expect(document.title).toBe('Вход — Авторская студия');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://avtorstudio.com/login');
    act(() => rootB.unmount());

    expect(document.title).toBe('Исходный заголовок');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://avtorstudio.com/');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Исходное описание');
    expect(document.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://avtorstudio.com/');
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });
});
