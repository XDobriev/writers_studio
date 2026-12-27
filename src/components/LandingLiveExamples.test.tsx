// @vitest-environment jsdom
// Доска и карта на лендинге отвечают на действия. Само перетаскивание проверяет e2e/landing-board.spec.ts.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { BoardChapter } from './LandingBoardCard';

let move: ((next: BoardChapter[], id: string) => void) | null = null;
vi.mock('./LandingBoardLive', async () => {
  const { LandingBoardCard } = await import('./LandingBoardCard');
  return {
    default: ({ chapters, onMove }: { chapters: BoardChapter[]; onMove: typeof move }) => {
      move = onMove;
      return chapters.map((c, i) => createElement('li', { key: c.id }, createElement(LandingBoardCard, { chapter: c, number: i + 1 })));
    },
  };
});

import { LandingBoard } from './LandingBoard';
import { LandingFeatures } from './LandingFeaturesSection';
import { LandingMap } from './LandingMap';

window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

let root: Root;
let host: HTMLDivElement;
afterEach(() => { act(() => root.unmount()); host.remove(); });

async function mount(el: ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, el)); });
}
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

describe('доска глав', () => {
  const titles = () => [...host.querySelectorAll('.lnd-board__card')].map((c) => `${c.children[0].textContent} ${c.children[1].textContent}`);

  it('после переноса глава получает новый номер, страница называет его и возвращает порядок', async () => {
    await mount(createElement(LandingBoard));
    await vi.waitFor(() => expect(move).not.toBeNull());
    const before = titles();
    expect(before[3]).toBe('Гл. 04 Дорога вдоль Тихой');
    expect(button('Вернуть порядок')).toBeUndefined();

    const cards = [...host.querySelectorAll('.lnd-board__card')].map((c, i) => ({ id: String(i + 1), title: c.children[1].textContent!, synopsis: '' }));
    act(() => move!([cards[0], cards[1], cards[3], cards[2], cards[4], cards[5]], '4'));
    expect(titles()[2]).toBe('Гл. 03 Дорога вдоль Тихой');
    expect(host.querySelector('.lnd-board__foot p')!.textContent).toBe('«Дорога вдоль Тихой» теперь глава 3');

    act(() => button('Вернуть порядок').click());
    expect(titles()).toEqual(before);
    expect(document.activeElement).toBe(host.querySelector('.lnd-board__foot p'));
  });
});

describe('карта', () => {
  it('место показывает главы, где упоминается, и героев этих глав', async () => {
    await mount(createElement(LandingMap));
    act(() => button('Серая Цапля').click());
    const info = host.querySelector('.lnd-map__info')!;
    expect(button('Серая Цапля').getAttribute('aria-pressed')).toBe('true');
    expect(info.querySelector('.lnd-map__place')!.textContent).toBe('Серая Цапля');
    expect([...info.querySelectorAll('li')].map((li) => [...li.children].map((c) => c.textContent)))
      .toEqual([['Гл. 03', 'Трактир «Серая Цапля»', 'Иней, Лето']]);
  });
});

it('примеры доступны с клавиатуры и программам чтения с экрана', async () => {
  await mount(createElement(LandingFeatures));
  const buttons = [...host.querySelectorAll('button')];
  expect(buttons.length).toBeGreaterThan(8);
  expect(buttons.filter((b) => b.tabIndex < 0 || b.closest('[aria-hidden="true"]'))).toEqual([]);
  act(() => button('Фокус').click());
  expect(button('Фокус').getAttribute('aria-pressed')).toBe('true');
});
