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
