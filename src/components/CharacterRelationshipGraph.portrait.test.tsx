// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CharacterRelationshipGraph } from './CharacterRelationshipGraph';
import type { Character } from '../lib/characters';
import type { CharacterRelationship } from '../lib/relationships';

const characters = ['a', 'b', 'c'].map((id, position) => ({ id, position, name: id, role: '', created_at: '' } as unknown as Character));
const relationships = ['b', 'c'].map((other) => ({ id: `a${other}`, char_a_id: 'a', char_b_id: other, label_a: 'друг', label_b: 'друг' } as unknown as CharacterRelationship));

let root: Root;
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; document.head.innerHTML = ''; vi.restoreAllMocks(); });

/** `phone` — сработал ли телефонный брейкпоинт CSS (в jsdom медиазапросов нет, задаём переменную сами). */
function viewBoxOn(width: number, phone = width < 480) {
  if (phone) document.head.innerHTML = '<style>.rel-graph-scroll { --atlas-portrait: 1; }</style>';
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(CharacterRelationshipGraph, { activeId: 'a', characters, relationships, onSelectCharacter: vi.fn(), onSelectRelationship: vi.fn() })));
  const [x, , boxWidth, boxHeight] = host.querySelector('.rel-graph')!.getAttribute('viewBox')!.split(' ').map(Number);
  const hero = Number(host.querySelector('.rel-atlas__node--hero .rel-atlas__portrait')!.getAttribute('cx'));
  return { middle: x + boxWidth / 2, hero, portrait: boxHeight > boxWidth };
}

describe('граф отношений на узком экране', () => {
  it.each([358, 1000])('при ширине %i px герой стоит по центру рамки', (width) => {
    const { middle, hero } = viewBoxOn(width);
    expect(middle).toBeCloseTo(hero);
  });

  it('число связей согласовано со словом', () => {
    viewBoxOn(1000);
    expect(document.querySelector('.rel-atlas__numbers')!.textContent).toBe('02 связи');
  });

  it('вертикальная раскладка — только на телефоне: узкая колонка планшета остаётся горизонтальной', () => {
    expect(viewBoxOn(462, false).portrait).toBe(false);
    act(() => root.unmount());
    document.body.innerHTML = '';
    expect(viewBoxOn(358, true).portrait).toBe(true);
  });
});

describe('подсказка о связи', () => {
  it.each([['с клавиатуры — появляется', true], ['касанием — нет: она закрыла бы героя', false]])('фокус %s', (_name, keyboard) => {
    viewBoxOn(358);
    const edge = document.querySelector<SVGGElement>('[data-relationship-id="ab"]')!;
    const matches = edge.matches.bind(edge);
    edge.matches = (selector: string) => (selector === ':focus-visible' ? keyboard : matches(selector));
    act(() => edge.focus());
    expect(!!document.querySelector('.rel-atlas__inspector')).toBe(keyboard);
    expect(!!document.querySelector('.rel-atlas--focused')).toBe(keyboard);
  });
});
