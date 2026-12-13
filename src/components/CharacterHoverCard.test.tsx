// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Character } from '../lib/characters';
import { CharacterHoverCard } from './CharacterHoverCard';

vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));

// Внешняя ширина карточки: 256 контента + 28 padding + 2 рамки.
const OUTER = 286;

let root: Root;
let host: HTMLDivElement;

function show(x: number, viewport: number, quote = '') {
  window.innerWidth = viewport;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const character = { id: 'c1', name: 'Иней Ворон', role: 'protagonist', quote } as Character;
  act(() => {
    root.render(createElement(MemoryRouter, null,
      createElement(CharacterHoverCard, { state: { character, x, y: 300 }, bookId: 'b1', onMouseEnter: vi.fn(), onMouseLeave: vi.fn() })));
  });
  const card = document.body.querySelector<HTMLElement>('.ym-hide-content')!;
  return { left: parseFloat(card.style.left), top: parseFloat(card.style.top), text: card.textContent ?? '' };
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('CharacterHoverCard', () => {
  it('на широком экране стоит справа от курсора', () => {
    expect(show(600, 1440).left).toBe(614);
  });

  it('у правого края переносится влево от курсора', () => {
    expect(show(1400, 1440).left).toBe(1400 - OUTER - 14);
  });

  it('на телефоне помещается в экран и не накрывает имя', () => {
    const { left, top } = show(104, 390);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + OUTER).toBeLessThanOrEqual(390 - 8);
    expect(top).toBeGreaterThan(300);
  });

  it('не удваивает кавычки, если цитата уже в них', () => {
    expect(show(600, 1440, '«Ни шагу назад»').text).not.toContain('««');
  });

  it('не трогает вложенные кавычки в начале цитаты', () => {
    expect(show(600, 1440, '„Город“, — сказала она.').text).toContain('«„Город“, — сказала она.»');
  });
});
