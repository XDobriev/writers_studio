// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article, ArticlePatch } from '../lib/encyclopedia';
import type { InviteRole } from '../lib/collaborators';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  onCreate: vi.fn(), onUpdate: vi.fn(), onDeleteConfirmed: vi.fn(), onRenameCategory: vi.fn(), patchLocal: vi.fn(),
}));
let articles: Article[] | undefined;
let collaborations: Record<string, InviteRole> = {};
let bookOwner = 'me';
let maxArticles = Infinity;
let screen = { isMobile: false, isTablet: false };
let chapters: { data?: { id: string; title: string; position: number; text: string }[]; isPending: boolean; isError: boolean };

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => screen }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b1', user_id: bookOwner, title: 'Книга' } }),
  useArticles: () => ({ data: articles, error: null }),
  useMyCollaborations: () => ({ data: collaborations }),
}));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ limits: { maxArticles }, ownerPlan: null }) }));
vi.mock('../lib/useArticleMutations', () => ({ useArticleMutations: () => api }));
vi.mock('../lib/useLocationChapters', () => ({ useChapterTextEntries: () => ({ ...chapters, refetch: vi.fn() }) }));
vi.mock('../components/Chrome', () => ({
  Sidebar: ({ subtitle }: { subtitle: string }) => createElement('aside', null, subtitle),
  WithMode: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/UpgradePrompt', () => ({
  UpgradePrompt: ({ open, feature }: { open: boolean; feature: string }) => (open ? createElement('div', { role: 'dialog' }, `лимит ${feature}`) : null),
}));

const { default: Encyclopedia } = await import('./Encyclopedia');

const a = (id: string, title: string, patch: Partial<Article> = {}): Article => ({
  id, book_id: 'b1', user_id: 'me', title, aliases: [], category: null, body: '', match_lowercase: true,
  created_at: '', updated_at: '', ...patch,
});

let root: Root | null = null;
let el: HTMLDivElement;
let where = '';
let go: (tree: 'page' | 'away') => Promise<void>;

function Where() {
  const { pathname, search } = useLocation();
  where = pathname + search;
  return null;
}

async function open(search = '') {
  el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  go = async (tree) => act(async () => {
    root!.render(createElement(MemoryRouter, { initialEntries: [`/books/b1/encyclopedia${search}`] },
      createElement(Where),
      createElement(Routes, null,
        createElement(Route, { path: '/books/:id/encyclopedia', element: tree === 'page' ? createElement(Encyclopedia) : null }),
        createElement(Route, { path: '*', element: null }))));
  });
  await go('page');
}

const text = () => el.textContent ?? '';
const labelled = <T extends HTMLElement>(label: string) => document.querySelector<T>(`[aria-label="${label}"]`);
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = (target: Element | null | undefined) => act(async () => { (target as HTMLElement).click(); });
async function type(field: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    field!.focus();
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(field, value);
    field!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const rows = () => [...el.querySelectorAll('.en-row__name')].map((r) => r.textContent);
const chips = () => [...el.querySelectorAll('.en-chips .chip')].map((c) => c.textContent);
/** Что и когда ушло на запись: каждая правка статьи, сложенная в один патч. */
const saved = () => Object.assign({}, ...api.patchLocal.mock.calls.map(([, patch]) => patch as ArticlePatch)) as ArticlePatch;

beforeEach(() => {
  vi.clearAllMocks();
  articles = [
    a('1', 'Синяя папка', { category: 'Улики', aliases: ['папка Лунина'], body: 'Картонная.' }),
    a('2', 'Билет до Вятки', { category: 'Улики' }),
    a('3', 'Губернский архив', { category: 'Архив' }),
    a('4', 'Понятой'),
  ];
  collaborations = {};
  bookOwner = 'me';
  maxArticles = Infinity;
  screen = { isMobile: false, isTablet: false };
  chapters = { data: [], isPending: false, isError: false };
  api.onUpdate.mockResolvedValue({ offline: false });
  api.onDeleteConfirmed.mockResolvedValue(undefined);
  api.onRenameCategory.mockImplementation(async (_from: string, to: string) => to);
});
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('список статей', () => {
  it('пустой раздел объясняет пользу и даёт одно действие', async () => {
    articles = [];
    await open();
    expect(text()).toContain('Что важно не забыть и не перепутать?');
    expect(text()).toContain('Заведите статью о том, что есть в вашей книге. Название подсветится в тексте глав, а описание откроется по наведению.');
    expect(button('Новая статья')).toBeDefined();
    expect([...document.querySelectorAll('button')].filter((b) => b.textContent?.includes('Новая статья'))).toHaveLength(1);
  });

  it('пока статей не дождались, не пишет, что их нет', async () => {
    articles = undefined;
    await open();
    expect(text()).not.toMatch(/нет статей|0 стат|Что важно/);
  });

  it('статьи по алфавиту, категории в фильтрах, «Без категории» последним', async () => {
    await open();
    expect(rows()).toEqual(['Билет до Вятки', 'Губернский архив', 'Понятой', 'Синяя папка']);
    expect(chips()).toEqual(['Все', 'Архив', 'Улики', 'Без категории']);
    expect(text()).toContain('4 статьи');

    await click(button('Улики'));
    expect(rows()).toEqual(['Билет до Вятки', 'Синяя папка']);
    await click(button('Без категории'));
    expect(rows()).toEqual(['Понятой']);
  });

  it('у всех статей есть категория — «Без категории» нет', async () => {
    articles = articles!.slice(0, 3);
    await open();
    expect(chips()).toEqual(['Все', 'Архив', 'Улики']);
  });

  it('категорий нет — нет и ряда фильтров', async () => {
    articles = [a('4', 'Понятой')];
    await open();
    expect(el.querySelector('.en-chips')).toBeNull();
  });

  it('поиск смотрит и в другие названия; ничего не нашлось — можно сбросить', async () => {
    await open();
    await type(labelled<HTMLInputElement>('Найти статью'), 'лунина');
    expect(rows()).toEqual(['Синяя папка']);
    await type(labelled<HTMLInputElement>('Найти статью'), 'ничего такого');
    expect(text()).toContain('Ничего не найдено');
    button('Сбросить')!.focus();
    await click(button('Сбросить'));
    // Кнопка исчезла, фокус не потерян.
    expect(document.activeElement).toBe(button('Все'));
    expect(rows()).toHaveLength(4);
  });
});

describe('статья', () => {
  it('на широком экране сразу открыта первая, ссылка открывает нужную', async () => {
    await open();
    expect(labelled<HTMLTextAreaElement>('Название статьи')!.value).toBe('Билет до Вятки');
    expect(where).toBe('/books/b1/encyclopedia?article=2');
  });

  it('открытая по ссылке показывает все поля', async () => {
    await open('?article=1');
    expect(labelled<HTMLTextAreaElement>('Название статьи')!.value).toBe('Синяя папка');
    expect(labelled<HTMLInputElement>('Категория')!.value).toBe('Улики');
    expect(labelled<HTMLTextAreaElement>('Другие названия')!.value).toBe('папка Лунина');
    expect(labelled<HTMLTextAreaElement>('Описание')!.value).toBe('Картонная.');
  });

  it('набранное видно сразу и не пропадает, если список перечитался до записи', async () => {
    await open('?article=1');
    await type(labelled<HTMLTextAreaElement>('Описание'), 'Картонная, без номера.');
    articles = articles!.map((x) => ({ ...x }));
    await go('page');
    expect(labelled<HTMLTextAreaElement>('Описание')!.value).toBe('Картонная, без номера.');
    expect(saved()).toEqual({ body: 'Картонная, без номера.' });
  });

  it('другие названия через запятую: без пустых и повторов, запятая во время набора не пропадает', async () => {
    await open('?article=2');
    await type(labelled<HTMLTextAreaElement>('Другие названия'), 'билет, Билет, ');
    expect(labelled<HTMLTextAreaElement>('Другие названия')!.value).toBe('билет, Билет, ');
    expect(saved().aliases).toEqual(['билет']);
  });

  it('пустая категория подсказывает примеры; «улики» становится существующей «Улики»', async () => {
    await open('?article=4');
    const field = labelled<HTMLInputElement>('Категория')!;
    expect(field.placeholder).toBe('Например: предметы, организации, термины');
    await type(field, 'ули');
    expect(api.patchLocal).not.toHaveBeenCalled();
    await type(field, 'улики ');
    await act(async () => field.blur());
    expect(saved()).toEqual({ category: 'Улики' });
    expect(field.value).toBe('Улики');
  });

  it.each(['назад', 'перезагрузка'])('категория, с которой не ушли, записывается: %s', async (how) => {
    await open('?article=4');
    await type(labelled<HTMLInputElement>('Категория'), 'Свидетели');
    if (how === 'назад') await go('away');
    else await act(async () => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });
    expect(api.onUpdate).toHaveBeenCalledWith('4', { category: 'Свидетели' }, undefined);
  });

  it('удаление — после подтверждения, открывается соседняя', async () => {
    api.onDeleteConfirmed.mockImplementation(async (id: string) => { articles = articles!.filter((x) => x.id !== id); });
    await open('?article=2');
    await click(labelled('Удалить статью'));
    expect(api.onDeleteConfirmed).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Удалить «Билет до Вятки»?');
    await click(button('Удалить'));
    expect(api.onDeleteConfirmed).toHaveBeenCalledWith('2');
    expect(where).toBe('/books/b1/encyclopedia?article=3');
  });

  const removeOpened = async () => {
    api.onDeleteConfirmed.mockImplementation(async (id: string) => { articles = articles!.filter((x) => x.id !== id); });
    await act(async () => { labelled('Удалить статью')!.focus(); });
    await click(labelled('Удалить статью'));
    await act(async () => { button('Удалить')!.focus(); });
    await click(button('Удалить'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  };
  const focusedRow = () => document.activeElement?.querySelector('.en-row__name')?.textContent;

  it('из середины списка открывается соседняя, а не первая, и фокус на её строке', async () => {
    await open('?article=3');
    await removeOpened();
    expect(where).toBe('/books/b1/encyclopedia?article=4');
    expect(focusedRow()).toBe('Понятой');
  });

  it('последнюю в списке заменяет предыдущая', async () => {
    await open('?article=1');
    await removeOpened();
    expect(where).toBe('/books/b1/encyclopedia?article=4');
    expect(focusedRow()).toBe('Понятой');
  });

  it('на телефоне после удаления — список, фокус на соседней статье; после последней — на «Новая статья»', async () => {
    screen = { isMobile: true, isTablet: true };
    articles = articles!.slice(0, 2);
    await open('?article=2');
    await removeOpened();
    expect(where).toBe('/books/b1/encyclopedia');
    expect(focusedRow()).toBe('Синяя папка');
    await click(document.activeElement);
    await removeOpened();
    expect(document.activeElement?.textContent?.trim()).toBe('Новая статья');
  });
});

describe('новая статья', () => {
  const created = a('new', '');
  beforeEach(() => {
    api.onCreate.mockImplementation(async () => { articles = [...articles!, created]; return created; });
  });

  it('?create=true создаёт и открывает её', async () => {
    await open('?create=true');
    expect(api.onCreate).toHaveBeenCalledTimes(1);
    expect(where).toBe('/books/b1/encyclopedia?article=new');
    expect(document.activeElement).toBe(labelled('Название статьи'));
  });

  it('пустая удаляется, когда с неё ушли', async () => {
    await open('?create=true');
    await click([...el.querySelectorAll('.en-row')].find((r) => r.textContent!.includes('Понятой')));
    expect(api.onDeleteConfirmed).toHaveBeenCalledWith('new');
  });

  it('не пустая, если вписана только категория', async () => {
    await open('?create=true');
    await type(labelled<HTMLInputElement>('Категория'), 'Свидетели');
    await go('away');
    expect(api.onDeleteConfirmed).not.toHaveBeenCalled();
  });

  it('фильтр и поиск не прячут новую статью', async () => {
    await open();
    await click(button('Архив'));
    await click(button('Новая статья'));
    expect(rows()).toContain('Без названия');
  });

  it('11-я статья на Free — окно Pro, прежние видны и правятся', async () => {
    maxArticles = 10;
    articles = Array.from({ length: 11 }, (_, i) => a(`n${i}`, `Статья ${i}`));
    await open();
    expect(rows()).toHaveLength(11);
    expect(labelled<HTMLTextAreaElement>('Название статьи')!.readOnly).toBe(false);
    await click(button('Новая статья'));
    expect(text()).toContain('лимит encyclopedia');
    expect(api.onCreate).not.toHaveBeenCalled();
  });
});

describe('переименование категории', () => {
  it('из выбранного фильтра; фильтр остаётся на новом имени', async () => {
    api.onRenameCategory.mockImplementation(async (from: string, to: string) => {
      articles = articles!.map((x) => (x.category === from ? { ...x, category: to } : x));
      return to;
    });
    await open();
    expect(labelled('Переименовать категорию')).toBeNull();
    await click(button('Улики'));
    await click(labelled('Переименовать категорию'));
    await type(labelled<HTMLInputElement>('Новое название категории'), 'Находки');
    await click(button('Готово'));
    expect(api.onRenameCategory).toHaveBeenCalledWith('Улики', 'Находки');
    expect(chips()).toContain('Находки');
    expect(rows()).toEqual(['Билет до Вятки', 'Синяя папка']);
  });

  // Клик в jsdom фокус не ставит, а в браузере он на нажатой кнопке, которая тут же исчезает.
  const press = async (target: Element | null) => { act(() => (target as HTMLElement).focus()); await click(target); };

  it.each(['Отмена', 'Escape', 'Готово'])('%s: фокус возвращается на «Переименовать»', async (way) => {
    api.onRenameCategory.mockImplementation(async (from: string, to: string) => {
      articles = articles!.map((x) => (x.category === from ? { ...x, category: to } : x));
      return to;
    });
    await open();
    await click(button('Улики'));
    await press(labelled('Переименовать категорию'));
    const field = labelled<HTMLInputElement>('Новое название категории')!;
    await type(field, 'Находки');
    if (way === 'Escape') await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    else await press(button(way) ?? null);
    expect(labelled('Новое название категории')).toBeNull();
    expect(document.activeElement).toBe(labelled('Переименовать категорию'));
  });

  it('сервер отказал: фокус в поле с набранным', async () => {
    // Как настоящая запись: категория сменилась в списке сразу, а после отказа вернулась.
    const before = articles!;
    let refuse = () => {};
    api.onRenameCategory.mockImplementationOnce((from: string, to: string) => {
      articles = before.map((x) => (x.category === from ? { ...x, category: to } : x));
      return new Promise((_, reject) => { refuse = () => { articles = before; reject(new Error('сбой')); }; });
    });
    await open();
    await click(button('Улики'));
    await press(labelled('Переименовать категорию'));
    await type(labelled<HTMLInputElement>('Новое название категории'), 'Находки');
    const done = button('Готово') as HTMLButtonElement;
    act(() => done.focus());
    await act(async () => { done.click(); });
    await type(labelled<HTMLInputElement>('Найти статью'), 'п'); // список перерисован с новой категорией
    act(() => (document.activeElement as HTMLElement).blur()); // отключённая кнопка теряет фокус
    await act(async () => { refuse(); });
    expect(labelled<HTMLInputElement>('Новое название категории')!.value).toBe('Находки');
    expect(document.activeElement).toBe(labelled('Новое название категории'));
  });

  it('незаписанная правка с прежней категорией не возвращает её', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.onUpdate.mockRejectedValue(new Error('сбой'));
    await open('?article=4');
    await type(labelled<HTMLInputElement>('Категория'), 'Улики');
    await click(button('Улики'));
    await click(labelled('Переименовать категорию'));
    await type(labelled<HTMLInputElement>('Новое название категории'), 'Находки');
    await click(button('Готово'));
    expect(api.patchLocal).toHaveBeenLastCalledWith('4', { category: 'Находки' });
  });

  it('последнюю статью категории перенесли в другую: форма закрывается, переименовывать нечего', async () => {
    await open();
    await click(button('Улики'));
    await click(labelled('Переименовать категорию'));
    articles = articles!.map((x) => (x.category === 'Улики' ? { ...x, category: 'Архив' } : x));
    await type(labelled<HTMLInputElement>('Найти статью'), 'п');
    expect(labelled('Новое название категории')).toBeNull();
  });

  it('предупреждает, что статьи объединятся с существующей категорией', async () => {
    await open();
    await click(button('Улики'));
    await click(labelled('Переименовать категорию'));
    await type(labelled<HTMLInputElement>('Новое название категории'), 'архив');
    expect(text()).toContain('Категория «Архив» уже есть: статьи объединятся.');
  });
});

describe('где встречается', () => {
  it('фраза и ссылка на главу', async () => {
    chapters.data = [{ id: 'c7', title: 'Второй ключ', position: 6, text: 'Без синей папки опись не сходилась.' }];
    await open('?article=1');
    const link = [...el.querySelectorAll('a')].find((x) => x.textContent!.includes('Второй ключ'))!;
    expect(link.getAttribute('href')).toBe('/books/b1/editor?chapter=c7');
    expect(link.querySelector('b')!.textContent).toBe('синей папки');
    expect(text()).toContain('1 глава');
  });

  it('нет упоминаний — подсказывает другие названия', async () => {
    await open('?article=1');
    expect(text()).toContain('В главах пока не встречается. Если слово есть в тексте, впишите его форму в «Другие названия».');
  });

  it('пока тексты грузятся и при сбое не пишет, что не встречается', async () => {
    chapters = { isPending: true, isError: false };
    await open('?article=1');
    expect(text()).not.toContain('не встречается');
    chapters = { isPending: false, isError: true };
    await go('page');
    expect(text()).not.toContain('не встречается');
    expect(button('Повторить')).toBeDefined();
  });
});

describe('читатель', () => {
  it('видит статью, но ничего не меняет', async () => {
    bookOwner = 'someone';
    collaborations = { b1: 'viewer' };
    await open('?article=1&create=true');
    expect(text()).toContain('Только чтение');
    expect(api.onCreate).not.toHaveBeenCalled();
    expect(button('Новая статья')).toBeUndefined();
    expect(labelled('Удалить статью')).toBeNull();
    expect(text()).toContain('В главах пока не встречается.');
    expect(text()).not.toContain('впишите');
    expect([...el.querySelectorAll('textarea')].every((f) => f.readOnly)).toBe(true);
    expect(labelled<HTMLInputElement>('Категория')!.readOnly).toBe(true);
    expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
    await click(button('Улики'));
    expect(labelled('Переименовать категорию')).toBeNull();
  });
});

describe('телефон', () => {
  it('длинное название занимает в списке две строки, а не девять', () => {
    const css = readFileSync('src/styles/encyclopedia.css', 'utf8');
    expect(css.match(/\.en-row__name \{[^}]*\}/)![0]).toMatch(/display: -webkit-box;.*-webkit-line-clamp: 2;.*overflow: hidden;/s);
  });

  it('сначала список, статья на весь экран, назад — к списку', async () => {
    screen = { isMobile: true, isTablet: true };
    await open();
    expect(rows()).toHaveLength(4);
    expect(labelled('Название статьи')).toBeNull();

    await click([...el.querySelectorAll('.en-row')][3]);
    expect(labelled<HTMLTextAreaElement>('Название статьи')!.value).toBe('Синяя папка');
    expect(rows()).toHaveLength(0);
    expect(labelled('Удалить статью')).not.toBeNull();
    expect(document.activeElement).toBe(labelled('К списку статей'));

    await click(labelled('К списку статей'));
    expect(rows()).toHaveLength(4);
    expect(document.activeElement?.textContent).toContain('Синяя папка');
  });
});
