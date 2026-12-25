// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Article } from '../lib/encyclopedia';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
import { ArticleHoverCard } from './ArticleHoverCard';

let root: Root;
const leave = vi.fn();
function show(patch: Partial<Article>) {
  const item = { id: 'a1', title: 'Синяя папка', category: 'Улики', body: 'Картонная.', aliases: [], ...patch } as unknown as Article;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(createElement(ArticleHoverCard, { state: { item, x: 100, y: 100 }, bookId: 'b1', onMouseEnter: vi.fn(), onMouseLeave: leave })));
  return document.querySelector('.loc-card')!;
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

it('категория, название, описание и переход к статье', () => {
  const card = show({});
  expect(card.textContent).toContain('Улики');
  expect(card.textContent).toContain('Синяя папка');
  expect(card.textContent).toContain('Картонная.');
  act(() => card.querySelector<HTMLButtonElement>('.loc-card__open')!.click());
  expect(navigate).toHaveBeenCalledWith('/books/b1/encyclopedia?article=a1');
  expect(leave).toHaveBeenCalled();
});

it('без категории и описания пустых строк нет', () => {
  const card = show({ category: null, body: '  ' });
  expect(card.querySelector('.loc-card__kind')).toBeNull();
  expect(card.querySelector('.loc-card__text')).toBeNull();
});

it('нашли по другому названию, а своего у статьи нет — показываем его', () => {
  expect(show({ title: '', aliases: ['папка Лунина'] }).textContent).toContain('папка Лунина');
});
