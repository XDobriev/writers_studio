// @vitest-environment jsdom
// Окно поиска по книге: результаты, непроверенное и переход.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BookCorpus, SearchSource } from '../lib/bookSearchSources';
import { closeBookSearch, openBookSearch } from '../lib/bookSearchStore';
import { QUERY_KEYS } from '../lib/queries';

const load = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } }, isOfflineSession: false }) }));
vi.mock('../lib/bookSearchSources', () => ({ loadBookCorpus: load }));

import BookSearchHost from './BookSearchHost';

const chapter = (id: string, title: string, html: string): SearchSource => ({ kind: 'chapter', id, title, html });
const corpus = (sources: SearchSource[], extra: Partial<BookCorpus> = {}): BookCorpus => ({
  sources, chapters: [], uncheckedChapters: 0, draftsUnchecked: false, listStale: false, reason: 'error', ...extra,
});

let root: Root;
let el: HTMLDivElement;
let client: QueryClient;
let location: ReturnType<typeof useLocation>;
let bookNo = 0;
let book = '';

function Probe() {
  location = useLocation();
  return null;
}

async function mount(path?: string) {
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client },
      createElement(MemoryRouter, { initialEntries: [path ?? `/books/${book}/outline`] },
        createElement(Probe), createElement(BookSearchHost))));
  });
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const text = () => dialog()?.textContent ?? '';
const input = () => dialog()!.querySelector('input')!;
const rows = () => [...dialog()!.querySelectorAll<HTMLButtonElement>('.book-search__hit')];
const button = (name: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === name);

async function open() {
  await act(async () => { openBookSearch(); });
  await settled(() => expect(dialog()).not.toBeNull());
}

async function type(value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Дождаться ответа: задержка ввода и разбор текстов. */
// Ждём порциями: внутри одного act React не перерисовывается, пока тот не закончится.
async function settled(check: () => void) {
  for (let left = 100; ; left--) {
    try { check(); return; } catch (e) { if (left === 0) throw e; }
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
}

// Окно грузится лениво: под нагрузкой первый разбор модуля не укладывался в ожидание.
beforeAll(async () => { await import('./BookSearchDialog'); }, 30_000);

beforeEach(() => {
  book = `b${++bookNo}`;
  client = new QueryClient();
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  load.mockReset().mockResolvedValue(corpus([
    chapter('c1', 'Начало', '<p>Старый кот спал.</p><p>Котёнок тоже.</p>'),
    chapter('c2', '', '<p>Здесь никого.</p>'),
    { kind: 'draft', id: 'd1', title: 'Набросок', html: '<p>Кот в мешке.</p>' },
  ]));
});

afterEach(async () => {
  await act(async () => { closeBookSearch(); root.unmount(); });
  el.remove();
  document.body.innerHTML = '';
});

describe('окно поиска по книге', () => {
  it('группирует совпадения по главам, затем свободные сцены, и считает все', async () => {
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));

    expect(text()).toContain('3 совпадения');
    expect(rows().map((r) => r.querySelector('mark')!.textContent)).toEqual(['кот', 'Кот', 'Кот']);
    expect(text().indexOf('Начало')).toBeLessThan(text().indexOf('Свободные сцены'));
    expect(text().indexOf('Свободные сцены')).toBeLessThan(text().indexOf('Набросок'));
    expect(text()).not.toContain('Без названия');
  });

  // Sentry кладёт aria-label и title нажатого элемента и его предков в «крошки».
  it('не выносит названия и текст в атрибуты, а группы называет заголовками', async () => {
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));

    const attributes = [...dialog()!.querySelectorAll('[aria-label], [title]')]
      .map((n) => `${n.getAttribute('aria-label')} ${n.getAttribute('title')}`).join(' ');
    expect(attributes).not.toMatch(/Начало|Набросок|кот/i);
    const section = rows()[0].closest('section')!;
    expect(document.getElementById(section.getAttribute('aria-labelledby')!)!.textContent).toContain('Начало');
  });

  it('пока тексты грузятся, не говорит, что ничего не найдено', async () => {
    let finish!: (value: BookCorpus) => void;
    load.mockReturnValue(new Promise<BookCorpus>((resolve) => { finish = resolve; }));
    await mount();
    await open();
    await type('жираф');
    await act(() => new Promise((r) => setTimeout(r, 300)));

    expect(text()).toContain('Проверяю');
    expect(text()).not.toContain('найдено');

    await act(async () => finish(corpus([chapter('c1', 'Начало', '<p>пусто</p>')])));
    await settled(() => expect(text()).toContain('Ничего не найдено'));
  });

  it('называет непроверенное, не пишет «Ничего не найдено» и даёт повторить', async () => {
    load.mockResolvedValue(corpus([chapter('c1', 'Начало', '<p>пусто</p>')], {
      uncheckedChapters: 3, draftsUnchecked: true, reason: 'offline',
    }));
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(text()).toContain('В проверенном ничего не найдено'));

    expect(text()).toContain('нет сети');
    expect(text()).toContain('Свободные сцены не проверены');
    expect(text()).toContain('3 главы не проверены');
    expect(text()).toContain('В проверенном ничего не найдено');
    expect(text()).not.toContain('Ничего не найдено');

    load.mockResolvedValue(corpus([chapter('c1', 'Начало', '<p>кот</p>')]));
    await act(async () => button('Повторить')!.click());
    await settled(() => expect(rows()).toHaveLength(1));
    expect(text()).not.toContain('не проверен');
  });

  it('предупреждает, что список глав не обновился', async () => {
    load.mockResolvedValue(corpus([], { listStale: true }));
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(text()).toContain('Список глав не обновился'));
    expect(text()).not.toContain('Ничего не найдено');
  });

  it('сбой чтения показывает ошибку, а не пустой результат', async () => {
    load.mockRejectedValue(new Error('idb'));
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(text()).toContain('Не удалось прочитать тексты'));
    expect(text()).not.toContain('Ничего не найдено');
    expect(button('Повторить')).toBeTruthy();
  });

  it('щелчок открывает редактор на этой главе и передаёт совпадение вне адреса', async () => {
    client.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '<p>старая копия</p>' });
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));
    await act(async () => rows()[1].click());

    await settled(() => expect(location.pathname).toBe(`/books/${book}/editor`));
    expect(location.search).toBe('?chapter=c1');
    expect(location.state.bookSearch).toMatchObject({ kind: 'chapter', id: 'c1', query: 'кот', index: 1, match: 'Кот' });
    // Копия в кэше отстаёт от найденного — переход не должен искать в ней.
    expect(client.getQueryData(QUERY_KEYS.chapterContent('c1'))).toBeUndefined();
  });

  it('сцену открывает по draft, текст открытой главы не выбрасывает', async () => {
    client.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '<p>набирается</p>' });
    await mount(`/books/${book}/editor?chapter=c1`);
    await open();
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ bookId: book, openChapterId: 'c1' }));
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));
    await act(async () => rows()[2].click());

    await settled(() => expect(location.search).toBe('?draft=d1'));
    expect(client.getQueryData(QUERY_KEYS.chapterContent('c1'))).toBeDefined();
  });

  it('помнит последний запрос книги и прячет окно от Метрики', async () => {
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));
    await act(async () => { closeBookSearch(); });
    await act(async () => { openBookSearch(); });

    await settled(() => expect(input().value).toBe('кот'));
    expect(dialog()!.classList.contains('ym-hide-content')).toBe(true);
    expect(dialog()!.classList.contains('ym-disable-keys')).toBe(true);
  });

  it('большой результат показывает частями, а считает целиком', async () => {
    load.mockResolvedValue(corpus([chapter('c1', 'Начало', '<p>кот </p>'.repeat(250))]));
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(100));
    expect(text()).toContain('250 совпадений');

    await act(async () => button('Показать ещё')!.click());
    expect(rows()).toHaveLength(200);
  });

  const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      code: 'KeyF', key: 'а', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...init,
    });
    act(() => { target.dispatchEvent(event); });
    return event;
  };

  it('открывается по Ctrl+Shift+F из поля и из текста, в любой раскладке', async () => {
    await mount();
    const text = document.body.appendChild(document.createElement('div'));
    text.setAttribute('contenteditable', 'true');

    expect(press(text).defaultPrevented).toBe(true);
    await settled(() => expect(dialog()).not.toBeNull());
  });

  it('в редакторе открывается по Ctrl+F, в любой раскладке', async () => {
    await mount(`/books/${book}/editor`);
    expect(press(document.body, { shiftKey: false }).defaultPrevented).toBe(true);
    await settled(() => expect(dialog()).not.toBeNull());
    // Повторное нажатие тоже не отдаётся поиску браузера.
    expect(press(input(), { shiftKey: false }).defaultPrevented).toBe(true);
  });

  it('по клавишам не открывается в «Фокусе», поверх другого окна и с другими модификаторами', async () => {
    await mount(`/books/${book}/focus`);
    expect(press(document.body).defaultPrevented).toBe(false);

    await act(async () => { root.unmount(); });
    root = createRoot(el);
    await mount();
    const other = document.body.appendChild(document.createElement('div'));
    other.setAttribute('aria-modal', 'true');
    press(document.body);
    other.remove();
    press(document.body, { shiftKey: false });
    press(document.body, { altKey: true });
    await act(() => new Promise((r) => setTimeout(r, 50)));

    expect(dialog()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('в режиме «Фокус» не открывается', async () => {
    await mount(`/books/${book}/focus`);
    await act(async () => { openBookSearch(); });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(dialog()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});
