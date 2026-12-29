// @vitest-environment jsdom
// Словарь не называет себя пустым, пока слова не загрузились или когда загрузка сорвалась.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const profile = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useProfile: () => profile.current,
}));

const { removeWord, addWord } = vi.hoisted(() => ({ removeWord: vi.fn(), addWord: vi.fn() }));
vi.mock('../lib/profiles', async (original) => ({
  ...(await original<typeof import('../lib/profiles')>()),
  removeWordFromDictionary: removeWord,
  addWordToDictionary: addWord,
}));

import Dictionary from './Dictionary';
import { QUERY_KEYS } from '../lib/queries';

let root: Root;
let host: HTMLDivElement;
const mount = (state: Record<string, unknown>) => {
  profile.current = state;
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><Dictionary /></MemoryRouter></QueryClientProvider>,
  ));
};
const input = () => host.querySelector<HTMLInputElement>('input[aria-label="Новое слово"]')!;

beforeEach(() => { host = document.createElement('div'); root = createRoot(host); });
afterEach(() => act(() => root.unmount()));

describe('Словарь', () => {
  it('пока слова грузятся, не пишет «пуст»', () => {
    mount({ data: undefined, isError: false });
    expect(host.textContent).toContain('Загрузка…');
    expect(host.textContent).not.toContain('Словарь пуст');
    expect(input().disabled).toBe(true);
  });

  it('при сбое загрузки предлагает повторить', () => {
    const refetch = vi.fn();
    mount({ data: undefined, isError: true, refetch });
    expect(host.textContent).toContain('Словарь не загрузился');
    expect(host.textContent).not.toContain('Словарь пуст');
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Повторить')!.click());
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('сервер не успел ответить — интернет автора не винит', () => {
    mount({ data: undefined, isError: true, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect(host.textContent).toContain('Ваши слова на месте. Сервер не успел ответить.');
    expect(host.textContent).not.toContain('Проверьте интернет');
  });

  it('загруженный словарь без слов — пуст, слово можно добавить', () => {
    mount({ data: { user_dictionary: [] }, isError: false });
    expect(host.textContent).toContain('Словарь пуст');
    expect(input().disabled).toBe(false);
  });

  it.each(['елкин', 'ЁЛК', 'ёлкин '])('поиск «%s» находит «ёлкин»', (query) => {
    mount({ data: { user_dictionary: ['ёлкин', 'магистр'] }, isError: false });
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Поиск по словарю"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...host.querySelectorAll('.dict-row span')].map(e => e.textContent)).toEqual(['ёлкин']);
  });

  it('ничего не найдено: кнопка очищает поиск и возвращает в него курсор', () => {
    document.body.append(host);
    mount({ data: { user_dictionary: ['ёлкин', 'магистр'] }, isError: false });
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Поиск по словарю"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'дракон');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.textContent).toContain('Ничего не найдено');
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Очистить поиск')!.click());
    expect(host.querySelectorAll('.dict-row')).toHaveLength(2);
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
    host.remove();
  });

  it.each([
    ['не подходит под поиск — поиск сброшен', 'дракон', ''],
    ['подходит — поиск остаётся', 'ёлка', 'елк'],
    ['не сохранилось — поиск остаётся', 'дракон', 'елк'],
    ['за время записи набрали другой запрос — он остаётся', 'дракон', 'маг'],
  ])('добавленное слово %s', async (name, word, left) => {
    let finish: () => void = () => {};
    addWord.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = name.startsWith('не сохранилось') ? () => reject(new Error('Failed to fetch')) : resolve;
    }));
    mount({ data: { user_dictionary: ['ёлкин', 'магистр'] }, isError: false });
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Поиск по словарю"]')!;
    const type = (field: HTMLInputElement, value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    type(search, 'елк');
    type(input(), word);
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Добавить')!.click());
    if (left === 'маг') type(search, 'маг');
    await act(async () => finish());
    expect(search.value).toBe(left);
  });

  it('слово не добавилось: набранное возвращается в поле, курсор остаётся там', async () => {
    let fail: (e: Error) => void = () => {};
    addWord.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    document.body.append(host);
    mount({ data: { user_dictionary: [] }, isError: false });
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), 'Электросеть');
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Добавить')!.click());
    expect(addWord).toHaveBeenCalledWith('u1', 'электросеть');
    expect(document.activeElement).toBe(input());
    expect(input().disabled).toBe(false);
    await act(async () => fail(new Error('Failed to fetch')));
    expect(input().value).toBe('Электросеть');
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    host.remove();
  });

  it('слово уже есть: говорит об этом, а не молча очищает поле', async () => {
    mount({ data: { user_dictionary: ['лиарис'] }, isError: false });
    const type = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const status = () => host.querySelector('[role=status]')!.textContent;
    addWord.mockClear();
    expect(status()).toBe('');
    type(' Лиарис ');
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Добавить')!.click());
    expect(status()).toBe('Слово «лиарис» уже есть в словаре.');
    expect(addWord).not.toHaveBeenCalled();
    type('в');
    expect(status()).toBe('');
  });

  it('слово не удалилось: сообщение закреплено с шапкой, а не вверху списка', async () => {
    removeWord.mockRejectedValueOnce(new Error('Failed to fetch'));
    mount({ data: { user_dictionary: ['верхнеозёрск'] }, isError: false });
    await act(async () => host.querySelector<HTMLButtonElement>('.dict-del')!.click());
    const alert = host.querySelector<HTMLElement>('[role=alert]')!;
    expect(alert.textContent).toContain('Нет соединения с сервером');
    expect(alert.parentElement!.style.position).toBe('sticky');
    expect(alert.parentElement!.querySelector('header')).not.toBeNull();
    expect(host.textContent).toContain('верхнеозёрск');
  });

  it.each(['удаление', 'добавление'])('сбой (%s) откатывает только своё слово: удалённое тем временем не возвращается', async (kind) => {
    let fail: (e: Error) => void = () => {};
    const pending = () => new Promise((_, reject) => { fail = reject; });
    const client = new QueryClient();
    const key = QUERY_KEYS.profile('u1');
    const start = kind === 'удаление' ? ['вельд', 'лиарис', 'маяк'] : ['лиарис', 'маяк'];
    client.setQueryData(key, { user_dictionary: start });
    const render = () => act(() => {
      profile.current = { data: client.getQueryData(key), isError: false };
      root.render(<QueryClientProvider client={client}><MemoryRouter><Dictionary /></MemoryRouter></QueryClientProvider>);
    });
    const remove = (word: string) => act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="Удалить «${word}»"]`)!.click());
    render();
    if (kind === 'удаление') {
      removeWord.mockImplementationOnce(pending);
      await remove('вельд');
    } else {
      addWord.mockImplementationOnce(pending);
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), 'вельд');
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Добавить')!.click());
    }
    render();
    removeWord.mockResolvedValueOnce(undefined);
    await remove('лиарис');
    await act(async () => fail(new Error('Failed to fetch')));
    const left = client.getQueryData<{ user_dictionary: string[] }>(key)!.user_dictionary;
    expect([...left].sort()).toEqual(kind === 'удаление' ? ['вельд', 'маяк'] : ['маяк']);
  });

  it('слово удалено: фокус на соседнем (и с кавычкой), после последнего — на заголовке', async () => {
    const client = new QueryClient();
    const key = QUERY_KEYS.profile('u1');
    client.setQueryData(key, { user_dictionary: ['амулет', 'бар"тер', 'вьюга'] });
    removeWord.mockResolvedValue(undefined);
    document.body.append(host);
    const render = () => act(() => {
      profile.current = { data: client.getQueryData(key), isError: false };
      root.render(<QueryClientProvider client={client}><MemoryRouter><Dictionary /></MemoryRouter></QueryClientProvider>);
    });
    const button = (word: string) => [...host.querySelectorAll<HTMLElement>('.dict-del')].find(b => b.getAttribute('aria-label') === `Удалить «${word}»`)!;
    render();
    for (const [word, next] of [['амулет', () => button('бар"тер')], ['вьюга', () => button('бар"тер')], ['бар"тер', () => null]] as const) {
      await act(async () => { button(word).focus(); button(word).click(); });
      render();
      if (next()) expect(document.activeElement).toBe(next());
      else expect(document.activeElement!.textContent).toBe('Словарь');
    }
    host.remove();
  });

  it('зажатый Enter удаляет одно слово, а не все подряд', () => {
    mount({ data: { user_dictionary: ['амулет', 'вьюга'] }, isError: false });
    const press = (repeat: boolean) => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
      act(() => { host.querySelector('.dict-del')!.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    expect(press(false)).toBe(false);
    expect(press(true)).toBe(true);
  });

  it('сорвавшееся фоновое обновление не прячет слова', () => {
    mount({ data: { user_dictionary: ['верхнеозёрск'] }, isError: true });
    expect(host.textContent).toContain('верхнеозёрск');
    expect(host.textContent).not.toContain('не загрузился');
  });

  it.each([
    ['открыт из закладки — ведёт на полку', 0, '/books'],
    ['открыт из раздела — возвращает в раздел', 1, null],
  ])('«Назад»: словарь %s', (_name, idx, path) => {
    window.history.replaceState({ idx }, '', '/dictionary');
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    profile.current = { data: { user_dictionary: [] }, isError: false };
    act(() => root.render(
      <QueryClientProvider client={new QueryClient()}><BrowserRouter><Dictionary /></BrowserRouter></QueryClientProvider>,
    ));
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Назад"]')!.click());
    if (path) {
      expect(go).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe(path);
    } else {
      expect(go).toHaveBeenCalledWith(-1);
    }
    go.mockRestore();
  });
});
