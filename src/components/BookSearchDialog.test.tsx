// @vitest-environment jsdom
// Окно поиска по книге: результаты, непроверенное и переход.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BookCorpus, SearchSource } from '../lib/bookSearchSources';
import { closeBookSearch, openBookReplace, openBookSearch } from '../lib/bookSearchStore';
import { QUERY_KEYS } from '../lib/queries';

const load = vi.hoisted(() => vi.fn());
const loadTimeline = vi.hoisted(() => vi.fn());
const replaceMatches = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } }, isOfflineSession: false }) }));
vi.mock('../lib/bookSearchSources', () => ({ loadBookCorpus: load, loadTimelineSources: loadTimeline }));
vi.mock('../lib/bookReplace', () => ({ replaceBookMatches: replaceMatches }));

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
  loadTimeline.mockReset().mockResolvedValue({ sources: [], unchecked: false, reason: 'error' });
  replaceMatches.mockReset().mockResolvedValue({
    replacedHits: 2, chaptersUpdated: 1, draftsUpdated: 1, timelineUpdated: 0,
    conflicts: 0, draftConflicts: 0, rescued: 0, queuedOffline: 0, queuedOnline: 0, failedTitles: [],
  });
});

afterEach(async () => {
  await act(async () => { closeBookSearch(); root.unmount(); });
  el.remove();
  document.body.innerHTML = '';
});

describe('клавиатура телефона', () => {
  it('«Найти» и прокрутка результатов убирают её, на компьютере Enter фокус не трогает', async () => {
    let touch = true;
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('coarse') && touch, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      await mount();
      await open();
      const input = document.querySelector<HTMLInputElement>('[aria-label="Что искать в книге"]')!;
      const enter = () => act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      input.focus();
      await enter();
      expect(document.activeElement).not.toBe(input);
      input.focus();
      await act(async () => { document.querySelector('.book-search__body')!.dispatchEvent(new Event('touchmove', { bubbles: true })); });
      expect(document.activeElement).not.toBe(input);
      touch = false;
      input.focus();
      await enter();
      expect(document.activeElement).toBe(input);
    } finally {
      window.matchMedia = original;
    }
  });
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

  describe('хронология в обычном поиске (F-33)', () => {
    const event = (id: string, title: string, description = ''): SearchSource => ({
      kind: 'timeline', id, title, html: '',
      timelineEvent: {
        id, book_id: book, user_id: 'u1', era: '', title, description, type: 'plot', chapter_id: null,
        character_ids: [], location_id: null, position: 0, created_at: '', updated_at: '',
      },
    });
    const found = (...sources: SearchSource[]) => ({ sources, unchecked: false, reason: 'error' as const });

    it('слово, которое есть только в событии, находится без «Заменить», и открывается это событие', async () => {
      loadTimeline.mockResolvedValue(found(event('e1', 'Пожар'), event('e2', 'Шторм', 'Сорвало паром')));
      await mount();
      await open();
      await type('паром');
      await settled(() => expect(rows()).toHaveLength(1));
      expect(text()).toContain('Хронология');
      expect(text()).toContain('Шторм');
      await act(async () => { rows()[0].click(); });
      expect(location.pathname + location.search).toBe(`/books/${book}/timeline?event=e2`);
    });

    it('пока хронология грузится, главы уже видны, а «Ничего не найдено» не пишется', async () => {
      let answer!: (value: ReturnType<typeof found>) => void;
      loadTimeline.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await mount();
      await open();
      await type('кот');
      await settled(() => expect(rows()).toHaveLength(3));
      expect(text()).toContain('3 совпадения, проверяю хронологию…');
      await type('паром');
      await settled(() => expect(rows()).toHaveLength(0));
      expect(text()).toContain('Проверяю…');
      expect(text()).not.toContain('Ничего не найдено');
      await act(async () => { answer(found()); });
      await settled(() => expect(text()).toContain('Ничего не найдено'));
    });

    it('сбой хронологии не мешает поиску по главам и назван', async () => {
      loadTimeline.mockRejectedValue(new Error('сбой'));
      await mount();
      await open();
      await type('кот');
      await settled(() => expect(rows()).toHaveLength(3));
      await settled(() => expect(text()).toContain('Хронология не проверена: ошибка загрузки.'));
      expect(button('Повторить')).toBeTruthy();
    });

    it('совпадения в событиях, не поместившиеся в первую часть списка, названы', async () => {
      load.mockResolvedValue(corpus([chapter('c1', 'Длинная', `<p>${'кот '.repeat(150)}</p>`)]));
      loadTimeline.mockResolvedValue(found(event('e1', 'Кот пропал')));
      await mount();
      await open();
      await type('кот');
      await settled(() => expect(text()).toContain('151 совпадение, из них в хронологии: 1'));
      expect(rows()).toHaveLength(100);
    });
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
    const textEl = document.body.appendChild(document.createElement('div'));
    textEl.setAttribute('contenteditable', 'true');

    expect(press(textEl).defaultPrevented).toBe(true);
    await settled(() => expect(dialog()).not.toBeNull());
    await settled(() => expect(text()).toContain('Ищет по главам'));
  });

  it('в редакторе открывается по Ctrl+F, в любой раскладке', async () => {
    await mount(`/books/${book}/editor`);
    expect(press(document.body, { shiftKey: false }).defaultPrevented).toBe(true);
    await settled(() => expect(dialog()).not.toBeNull());
    await settled(() => expect(text()).toContain('Ищет по главам'));
    // Повторное нажатие тоже не отдаётся поиску браузера.
    expect(press(input(), { shiftKey: false }).defaultPrevented).toBe(true);
  });

  it('по клавишам не открывается вне разделов книги, поверх другого окна и с другими модификаторами', async () => {
    await mount(`/books/${book}/unknown`);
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

  it('вне разделов книги не открывается', async () => {
    await mount(`/books/${book}/unknown`);
    await act(async () => { openBookSearch(); });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(dialog()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('F-16: замена требует подтверждения, отказ не меняет текст, а снятые галочки пропускаются', async () => {
    await mount();
    await open();
    await type('кот');
    await settled(() => expect(rows()).toHaveLength(3));

    await act(async () => { button('Заменить')!.click(); });
    await settled(() => expect(dialog()!.querySelector('input[aria-label="На что заменить"]')).not.toBeNull());

    const replaceInput = dialog()!.querySelector<HTMLInputElement>('input[aria-label="На что заменить"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(replaceInput, 'пёс');
      replaceInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Снимаем галочку с второго совпадения («Котёнок») — остаётся 2 выбранных.
    const checks = [...dialog()!.querySelectorAll<HTMLInputElement>('.book-search__check')];
    expect(checks).toHaveLength(3);
    await act(async () => { checks[1].click(); });
    expect(button('Заменить (2)')).toBeTruthy();

    // Нажимаем «Заменить (2)», затем «Отмена» — замена не вызывается.
    await act(async () => { button('Заменить (2)')!.click(); });
    expect(text()).toContain('Заменить 2 совпадения на «пёс»');
    await act(async () => { button('Отмена')!.click(); });
    expect(replaceMatches).not.toHaveBeenCalled();

    // Подтверждаем: уходят ровно 2 выбранных совпадения.
    await act(async () => { button('Заменить (2)')!.click(); });
    await act(async () => { button('Да, заменить')!.click(); });
    await settled(() => expect(replaceMatches).toHaveBeenCalledTimes(1));

    const call = replaceMatches.mock.calls[0][0];
    expect(call.replacement).toBe('пёс');
    expect(call.targets.reduce((n: number, t: { hits: unknown[] }) => n + t.hits.length, 0)).toBe(2);
    expect(text()).toContain('Заменено 2 совпадения');
  });

  it('F-16: открытие из переименования героя сразу показывает главы и хронологию с подставленными именами', async () => {
    load.mockResolvedValue(corpus([chapter('c1', 'Глава 1', '<p>Иней Ворон ждала у башни.</p>')]));
    loadTimeline.mockResolvedValue({
      sources: [{
        kind: 'timeline',
        id: 'e1',
        title: 'Находка карты',
        html: '',
        timelineEvent: {
          id: 'e1', book_id: book, user_id: 'u1', era: '', title: 'Находка карты',
          description: 'Союз Стена и Иней', type: 'character', chapter_id: 'c1', position: 0,
          created_at: '', updated_at: '',
        },
      }],
      unchecked: false,
      reason: 'error',
    });

    await mount(`/books/${book}/characters`);
    await act(async () => {
      openBookReplace({ query: 'Иней', replace: 'Рута' });
    });
    await settled(() => expect(rows()).toHaveLength(2));

    expect(input().value).toBe('Иней');
    const replaceInput = dialog()!.querySelector<HTMLInputElement>('input[aria-label="На что заменить"]')!;
    expect(replaceInput.value).toBe('Рута');
    expect(text()).toContain('Хронология');
    expect(text()).toContain('Находка карты');

    // Sentry privacy: даже в режиме замены текст автора не попадает в aria-label/title.
    const attributes = [...dialog()!.querySelectorAll('[aria-label], [title]')]
      .map((n) => `${n.getAttribute('aria-label')} ${n.getAttribute('title')}`).join(' ');
    expect(attributes).not.toMatch(/Иней|Рута|Находка|Глава/i);

    // Повторный вызов openBookReplace при уже открытом окне обновляет поля.
    await act(async () => {
      openBookReplace({ query: 'Ворон', replace: 'Сокол' });
    });
    expect(input().value).toBe('Ворон');
    expect(dialog()!.querySelector<HTMLInputElement>('input[aria-label="На что заменить"]')!.value).toBe('Сокол');

    // Повторное обычное открытие (Ctrl+F) сбрасывает режим замены и старый текст замены.
    await act(async () => { closeBookSearch(); });
    await open();
    expect(dialog()!.querySelector('input[aria-label="На что заменить"]')).toBeNull();
    await act(async () => { button('Заменить')!.click(); });
    expect(dialog()!.querySelector<HTMLInputElement>('input[aria-label="На что заменить"]')!.value).toBe('');
  });

  it('F-16: для открытой главы не обещает «Версии», Escape закрывает подтверждение, а конфликт сцены назван честно', async () => {
    load.mockResolvedValue(corpus([chapter('c1', 'Глава 1', '<p>Иней ждала.</p>')]));
    replaceMatches.mockResolvedValue({
      replacedHits: 1, chaptersUpdated: 0, draftsUpdated: 1, timelineUpdated: 0,
      conflicts: 0, draftConflicts: 1, rescued: 0, queuedOffline: 0, queuedOnline: 0, failedTitles: [],
    });
    await mount(`/books/${book}/editor?chapter=c1`);
    await act(async () => { openBookReplace({ query: 'Иней', replace: 'Рута' }); });
    await settled(() => expect(rows()).toHaveLength(1));

    await act(async () => { button('Заменить (1)')!.click(); });
    expect(text()).toContain('Ctrl+Z');
    expect(text()).not.toContain('«Версиях»');

    // Escape отменяет подтверждение, оставляет окно поиска открытым и возвращает фокус на триггер.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role="region"][aria-label="Подтверждение замены"]')).toBeNull();
    expect(document.activeElement).toBe(button('Заменить (1)'));

    // Конфликт свободной сцены сообщает об отдельной сцене, а не о «Версиях».
    await act(async () => { button('Заменить (1)')!.click(); });
    await act(async () => { button('Да, заменить')!.click(); });
    await settled(() => expect(text()).toContain('отдельной сценой'));
    expect(text()).not.toContain('сохранён в «Версиях»');
  });

  it('F-16: <StrictMode> не сбрасывает режим замены и текст из openBookReplace', async () => {
    load.mockResolvedValue(corpus([chapter('c1', 'Глава 1', '<p>Иней ждала.</p>')]));
    await act(async () => {
      root.render(createElement(StrictMode, null,
        createElement(QueryClientProvider, { client },
          createElement(MemoryRouter, { initialEntries: [`/books/${book}/characters`] },
            createElement(Probe), createElement(BookSearchHost)))));
    });
    await act(async () => { openBookReplace({ query: 'Иней', replace: 'Рута' }); });
    await settled(() => expect(rows()).toHaveLength(1));

    expect(input().value).toBe('Иней');
    const replaceInput = dialog()!.querySelector<HTMLInputElement>('input[aria-label="На что заменить"]');
    expect(replaceInput).not.toBeNull();
    expect(replaceInput!.value).toBe('Рута');
  });

  it('F-16: повторная загрузка сбрасывает устаревшую хронологию до прихода нового ответа', async () => {
    const makeTimeline = (desc: string) => ({
      sources: [{
        kind: 'timeline' as const,
        id: 'e1',
        title: 'Событие',
        html: '',
        timelineEvent: {
          id: 'e1', book_id: book, user_id: 'u1', era: '', title: 'Событие',
          description: desc, type: 'character' as const, chapter_id: null, position: 0,
          created_at: '', updated_at: '',
        },
      }],
      unchecked: false,
      reason: 'error' as const,
    });
    load.mockResolvedValue(corpus([chapter('c1', 'Глава 1', '<p>Пусто.</p>')]));
    let resolveReload!: (v: ReturnType<typeof makeTimeline>) => void;
    loadTimeline
      .mockResolvedValueOnce(makeTimeline('Иней пришёл'))
      .mockImplementationOnce(() => new Promise((r) => { resolveReload = r; }));

    await mount();
    await act(async () => { openBookReplace({ query: 'Иней', replace: 'Рута' }); });
    await settled(() => expect(rows()).toHaveLength(1));
    expect(text()).toContain('Событие');
    expect(text()).toContain('пришёл');

    await act(async () => { button('Заменить (1)')!.click(); });
    await act(async () => { button('Да, заменить')!.click(); });
    // После замены запустился reload: пока хронология не обновилась, старое совпадение скрыто.
    await settled(() => expect(loadTimeline).toHaveBeenCalledTimes(2));
    expect(rows()).toHaveLength(0);
    expect(text()).toContain('Проверяю');

    await act(async () => { resolveReload(makeTimeline('Рута пришла')); });
    await settled(() => expect(text()).toContain('Ничего не найдено'));
  });

  it('F-16: порядок кнопок подтверждения, возврат фокуса (Отмена / подложка), aria-labelledby чекбоксов и блокировка до дебаунса', async () => {
    load.mockResolvedValue(corpus([
      chapter('c1', 'Глава 1', '<p>Иней в первой.</p>'),
      chapter('c2', 'Глава 2', '<p>Иней во второй.</p>'),
      { kind: 'draft', id: 'd1', title: 'Сцена', html: '<p>Иней в сцене.</p>' },
    ]));
    await mount(`/books/${book}/editor?chapter=c1`);
    await act(async () => { openBookReplace({ query: 'Иней', replace: 'Рута' }); });
    await settled(() => expect(rows()).toHaveLength(3));

    // Чекбоксы связаны с соседними кнопками через уникальные aria-labelledby без текста в aria-label.
    const checks = [...dialog()!.querySelectorAll<HTMLInputElement>('.book-search__check')];
    const hitButtons = rows();
    expect(checks.map((c) => c.getAttribute('aria-labelledby'))).toEqual(hitButtons.map((b) => b.id));
    expect(new Set(checks.map((c) => c.getAttribute('aria-labelledby'))).size).toBe(3);

    // Пока query !== debounced, кнопка «Заменить (N)» заблокирована.
    await type('Ине');
    const trigger = button('Заменить (3)')!;
    expect(trigger.disabled).toBe(true);
    await settled(() => expect(trigger.disabled).toBe(false));

    // Сочетает обе подсказки («Версии» + Ctrl+Z), если выбраны и открытая, и другие главы;
    // безопасное действие «Отмена» идёт первым; region вместо вложенного alertdialog.
    await act(async () => { trigger.click(); });
    const confirmRegion = dialog()!.querySelector<HTMLElement>('[role="region"][aria-label="Подтверждение замены"]')!;
    expect(confirmRegion).not.toBeNull();
    expect(dialog()!.querySelector('[role="alertdialog"]')).toBeNull();
    expect(confirmRegion.textContent).toContain('Прежний текст глав сохранится в «Версиях».');
    expect(confirmRegion.textContent).toContain('Правку в открытой главе можно отменить через Ctrl+Z.');
    const actionLabels = [...confirmRegion.querySelectorAll('button')].map((b) => b.textContent);
    expect(actionLabels).toEqual(['Отмена', 'Да, заменить']);

    // Отмена кнопкой возвращает фокус на триггер.
    await act(async () => { button('Отмена')!.click(); });
    expect(document.activeElement).toBe(trigger);

    // Клик по подложке отменяет подтверждение и возвращает фокус на триггер.
    await act(async () => { trigger.click(); });
    const scrim = document.querySelector<HTMLElement>('.dialog-scrim')!;
    await act(async () => {
      scrim.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      scrim.click();
    });
    expect(dialog()!.querySelector('[role="region"][aria-label="Подтверждение замены"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('F-16: учитывает openDraftId, блокирует «Повторить» во время замены и честно сообщает о queuedOnline и rescued', async () => {
    load.mockResolvedValue(corpus(
      [{ kind: 'draft', id: 'd1', title: 'Сцена', html: '<p>Иней в сцене.</p>' }],
      { uncheckedChapters: 1, reason: 'error' },
    ));
    let finishReplace!: (v: unknown) => void;
    replaceMatches.mockImplementationOnce(() => new Promise((r) => { finishReplace = r; }));

    await mount(`/books/${book}/editor?draft=d1`);
    await act(async () => { openBookReplace({ query: 'Иней', replace: 'Рута' }); });
    await settled(() => expect(rows()).toHaveLength(1));

    await act(async () => { button('Заменить (1)')!.click(); });
    expect(text()).toContain('Правку в открытой сцене можно отменить через Ctrl+Z.');

    await act(async () => { button('Да, заменить')!.click(); });
    expect(button('Повторить')!.disabled).toBe(true);

    await act(async () => {
      finishReplace({
        replacedHits: 1, chaptersUpdated: 0, draftsUpdated: 1, timelineUpdated: 0,
        conflicts: 0, draftConflicts: 0, rescued: 1, queuedOffline: 0, queuedOnline: 1, failedTitles: [],
      });
    });
    await settled(() => expect(text()).toContain('поставлена в очередь и отправится автоматически'));
    expect(text()).not.toContain('при возврате сети');
    expect(text()).toContain('сохранён отдельной свободной сценой');
  });
});
