// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LocationHoverCard } from './LocationHoverCard';
import { useLocationHover } from '../lib/useLocationHover';
import type { Location } from '../lib/locations';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

const place = { id: 'l1', name: 'Ривенделл', type: 'city', role: 'Укрытие эльфов', description: '' } as unknown as Location;

let root: Root;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; vi.useRealTimers(); });
beforeEach(() => navigate.mockClear());

describe('LocationHoverCard', () => {
  it('показывает название, тип и роль; кнопка ведёт на карту с выбранным местом', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const leave = vi.fn();
    act(() => root.render(createElement(LocationHoverCard, { state: { location: place, x: 100, y: 100 }, bookId: 'b1', onMouseEnter: vi.fn(), onMouseLeave: leave })));
    const card = document.querySelector('.loc-card')!;
    expect(card.textContent).toContain('Ривенделл');
    expect(card.textContent).toContain('Город');
    expect(card.textContent).toContain('Укрытие эльфов');
    act(() => { card.querySelector<HTMLButtonElement>('.loc-card__open')!.click(); });
    expect(navigate).toHaveBeenCalledWith('/books/b1/map?loc=l1');
    expect(leave).toHaveBeenCalled();
  });
});

function Probe({ el, locations }: { el: HTMLElement; locations: Location[] }) {
  const { shown } = useLocationHover(el, locations);
  return createElement('output', null, shown?.location.name ?? '');
}

describe('useLocationHover', () => {
  it('открывает карточку только после задержки и только над подсвеченным названием', () => {
    vi.useFakeTimers();
    const editor = document.createElement('div');
    editor.innerHTML = '<p>Он шёл в <span data-loc-id="l1">Ривенделл</span>, а потом домой.</p>';
    document.body.appendChild(editor);
    const out = document.createElement('div');
    document.body.appendChild(out);
    root = createRoot(out);
    act(() => root.render(createElement(Probe, { el: editor, locations: [place] })));
    const target = editor.querySelector('span')!;
    document.elementFromPoint = () => target;
    act(() => { editor.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 5, bubbles: true })); });
    expect(out.textContent).toBe('');
    act(() => { vi.advanceTimersByTime(600); });
    expect(out.textContent).toBe('Ривенделл');
    document.elementFromPoint = () => editor.querySelector('p');
    act(() => { editor.dispatchEvent(new MouseEvent('mousemove', { clientX: 9, clientY: 9, bubbles: true })); });
    act(() => { vi.advanceTimersByTime(600); });
    expect(out.textContent).toBe('');
  });
});
