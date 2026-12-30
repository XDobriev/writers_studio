// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { BookCard } from './BookCard';
import type { Book } from '../lib/supabase';

const BOOK = {
  id: 'b1', user_id: 'owner', title: 'Тихий дом', author: null, genre: null, genres: [], cover: '', goal: 0, words: 10,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z',
} as unknown as Book;

let root: Root;
let host: HTMLDivElement;

function mount(sharedRole?: 'editor' | 'viewer', book: Book = BOOK) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(MemoryRouter, null,
      createElement(BookCard, { book, onEdit: vi.fn(), onCreateSequel: vi.fn(), sharedRole })));
  });
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('BookCard: процент цели', () => {
  it('не пишет 100%, пока до цели остались слова, и не обрезает перевыполнение', () => {
    mount(undefined, { ...BOOK, words: 79_900, goal: 80_000 });
    expect(host.textContent).toContain('99%');
    act(() => root.unmount()); host.remove();
    mount(undefined, { ...BOOK, words: 90_500, goal: 80_000 });
    expect(host.textContent).toContain('113%');
  });
});

describe('BookCard: название', () => {
  it('короткое не затухает снизу, длинное слово переносится, а не обрезается', () => {
    mount();
    const title = [...host.querySelectorAll<HTMLElement>('div')].find((el) => el.children.length === 0 && el.textContent === BOOK.title)!;
    expect(title.getAttribute('style')).not.toContain('mask');
    expect(title.style.overflowWrap).toBe('anywhere');
  });
});

describe('BookCard: автор', () => {
  it('длинное имя остаётся в одной строке и не поднимает название под кнопку меню', () => {
    const author = 'Елена Константинопольская-Рождественская, Александр Благовещенский и Мария Преображенская';
    mount(undefined, { ...BOOK, author });
    const line = [...host.querySelectorAll<HTMLElement>('div')].find((el) => el.children.length === 0 && el.textContent === author)!;
    expect([line.style.whiteSpace, line.style.overflow, line.style.textOverflow]).toEqual(['nowrap', 'hidden', 'ellipsis']);
  });
});

describe('BookCard: своя обложка', () => {
  it('жанр, название и автор лежат на общем затемнении; у стандартной обложки его нет', () => {
    mount(undefined, { ...BOOK, author: 'Анна Лаврова', genre: 'Фэнтези', cover: 'https://example.com/white.webp' });
    expect(host.querySelector('.book-card__caption--image')?.textContent).toBe('ФэнтезиТихий домАнна Лаврова');
    act(() => root.unmount()); host.remove();
    mount(undefined, { ...BOOK, cover: '#7c1d1d' });
    expect(host.querySelector('.book-card__caption')).not.toBeNull();
    expect(host.querySelector('.book-card__caption--image')).toBeNull();
  });
});

describe('BookCard: дата правки', () => {
  it('правка другого года называет год', () => {
    const year = new Date().getFullYear() - 1;
    mount(undefined, { ...BOOK, updated_at: new Date(year, 5, 3, 12).toISOString() });
    expect(host.textContent).toMatch(new RegExp(`изм\\. 3 июн\\S* ${year}`));
  });
});

describe('BookCard: чужая книга', () => {
  it('у своей книги есть меню, роли нет', () => {
    mount();
    expect(host.querySelector('.book-card__menu')).not.toBeNull();
    expect(host.textContent).not.toContain('Редактор');
  });
  it('у чужой книги метка роли и нет меню владельца', () => {
    mount('editor');
    expect(host.textContent).toContain('Редактор');
    expect(host.querySelector('.book-card__menu')).toBeNull();
  });
  it('читатель подписан отдельно', () => {
    mount('viewer');
    expect(host.textContent).toContain('Читатель');
  });
});

describe('BookCard: демо-книга', () => {
  it('плашка «Пример романа» стоит слева и не закрывает кнопку меню справа', () => {
    mount(undefined, { ...BOOK, is_sample: true } as Book);
    const badge = [...host.querySelectorAll('div')].find((el) => el.textContent === 'Пример романа')!;
    expect(badge.style.left).not.toBe('');
    expect(badge.style.right).toBe('');
    expect(host.querySelector('.book-card__menu')).not.toBeNull();
  });
});
