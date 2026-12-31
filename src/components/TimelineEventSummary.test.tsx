// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { ChapterMeta } from '../lib/chapters';
import type { TimelineEvent } from '../lib/timeline';
import { TimelineEventCard } from './TimelineEventCard';
import { TimelineEventSummary, chapterLabel } from './TimelineEventSummary';

const chapters = [
  { id: 'c1', title: 'Начало' },
  { id: 'c2', title: 'Осада' },
] as ChapterMeta[];

const event = (patch: Partial<TimelineEvent> = {}): TimelineEvent =>
  ({
    id: 'e1',
    book_id: 'b1',
    user_id: 'u1',
    era: 'Зима 824',
    title: 'Падение Северной башни',
    description: 'Ночью гарнизон оставил пост.',
    type: 'plot',
    chapter_id: 'c2',
    position: 0,
    ...patch,
  }) as TimelineEvent;

describe('chapterLabel', () => {
  it('нумерует главу как в списке карточки', () => {
    expect(chapterLabel('c2', chapters)).toBe('02 · Осада');
  });

  it('без привязки или при удалённой главе — null', () => {
    expect(chapterLabel(null, chapters)).toBeNull();
    expect(chapterLabel('gone', chapters)).toBeNull();
  });
});

describe('TimelineEventSummary', () => {
  let host: HTMLDivElement;
  let root: Root;
  const onOpen = vi.fn();

  const render = (ev: TimelineEvent) => {
    act(() => {
      root.render(<TimelineEventSummary event={ev} chapters={chapters} people={[]} places={[]} onOpen={onOpen} />);
    });
  };

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    onOpen.mockClear();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('показывает эру, тип, название, описание и главу без полей ввода', () => {
    render(event());
    const text = host.textContent ?? '';
    expect(text).toContain('Зима 824 · Сюжет');
    expect(text).toContain('Падение Северной башни');
    expect(text).toContain('Ночью гарнизон оставил пост.');
    expect(text).toContain('02 · Осада');
    expect(host.querySelector('input, textarea, select')).toBeNull();
  });

  it('пустое название заменяет подписью «Без названия»', () => {
    render(event({ title: '' }));
    expect(host.querySelector('.tl-summary__title--empty')?.textContent).toBe('Без названия');
  });

  it('без эры, описания и главы не рисует лишних строк', () => {
    render(event({ era: '', description: '', chapter_id: null, type: 'world' }));
    expect(host.querySelector('.tl-summary__meta')?.textContent).toBe('Мир');
    expect(host.querySelector('.tl-summary__desc')).toBeNull();
    expect(host.querySelector('.tl-summary__chapter')).toBeNull();
  });

  it('тап по карточке вызывает onOpen', () => {
    render(event());
    act(() => {
      host.querySelector<HTMLButtonElement>('button.tl-summary')!.click();
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('TimelineEventCard: строка типов', () => {
  it('удаление — корзина вне списка типов: крестик под ними читался как «закрыть»', () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<MemoryRouter><TimelineEventCard event={event()} chapters={chapters} people={[]} places={[]} onUpdate={() => {}} onDelete={() => {}} /></MemoryRouter>));
    const types = host.querySelector('[role="group"][aria-label="Тип события"]')!;
    expect([...types.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Сюжет', 'Персонаж', 'Мир', 'Другое']);
    const del = host.querySelector('[aria-label="Удалить событие"]')!;
    expect(types.contains(del)).toBe(false);
    expect(del.textContent).toBe('');
    expect(del.querySelector('svg')).not.toBeNull();
    act(() => root.unmount());
  });

  it('на телефоне типы высотой 36 px, а не 22', () => {
    const css = readFileSync('src/styles/design-system.css', 'utf8');
    expect(css).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\) \{[^@]*\.tl-types \.chip \{ height: 36px;/);
  });
});
