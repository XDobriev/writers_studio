// @vitest-environment jsdom
// Словарь не называет себя пустым, пока слова не загрузились или когда загрузка сорвалась.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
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

  it('сорвавшееся фоновое обновление не прячет слова', () => {
    mount({ data: { user_dictionary: ['верхнеозёрск'] }, isError: true });
    expect(host.textContent).toContain('верхнеозёрск');
    expect(host.textContent).not.toContain('не загрузился');
  });
});
