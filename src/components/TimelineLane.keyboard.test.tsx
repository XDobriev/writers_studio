// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { TimelineLane } from './TimelineLane';

// В jsdom нет раскладки: виртуализацию заменяем списком всех строк, ширину ленты задаём сами.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 340,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 340 })),
  }),
}));

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe() { this.cb([{ contentRect: { width: 900 } }]); }
    unobserve() {}
    disconnect() {}
  });
});

const event = (id: string, position: number) => (
  { id, book_id: 'b1', era: '', title: `Событие ${id}`, description: '', type: 'plot', chapter_id: null, position }
);

describe('лента хронологии: клавиатура', () => {
  it('пробел на ручке берёт событие, а не открывает карточку', async () => {
    const onSelect = vi.fn();
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(TimelineLane, {
        events: [event('1', 0), event('2', 1)],
        activeEventId: null, dragEnabled: true, onSelect, onAdd: () => {}, onDragEnd: () => {},
      } as never));
    });
    const handle = host.querySelector<HTMLElement>('[title="Перетащить"]')!;

    await act(async () => {
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    });

    expect(onSelect).not.toHaveBeenCalled();
    expect(handle.getAttribute('aria-pressed')).toBe('true');
    act(() => root.unmount());
    host.remove();
  });
});
