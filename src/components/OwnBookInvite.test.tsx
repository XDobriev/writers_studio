// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Book } from '../lib/supabase';
import { OwnBookInvite } from './OwnBookInvite';

let books: Partial<Book>[] | undefined;
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('../lib/queries', () => ({ useBooks: () => ({ data: books }) }));

const sample = { id: 's', user_id: 'me', is_sample: true };
let root: Root;
let host: HTMLDivElement;

function show(book: Partial<Book>, shelf: Partial<Book>[] | undefined) {
  books = shelf;
  host = document.createElement('div');
  root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(OwnBookInvite, { book: book as Book }))));
  return host.querySelector('a');
}

afterEach(() => act(() => root.unmount()));

describe('Из учебной книги к своей', () => {
  it('в учебной книге ведёт к созданию своей', () => {
    expect(show(sample, [sample])?.getAttribute('href')).toBe('/books?fork=true');
  });

  it('чужая книга соавтора своей не считается', () => {
    expect(show(sample, [sample, { id: 'x', user_id: 'other' }])).not.toBeNull();
  });

  it('молчит, когда своя книга уже есть, полка не загрузилась или книга не учебная', () => {
    expect(show(sample, [sample, { id: 'b', user_id: 'me' }])).toBeNull();
    act(() => root.unmount());
    expect(show(sample, undefined)).toBeNull();
    act(() => root.unmount());
    expect(show({ id: 'b', user_id: 'me' }, [])).toBeNull();
  });
});
