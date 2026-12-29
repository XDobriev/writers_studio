// @vitest-environment jsdom
// Поиск по тексту заметок и переход из карточки в главу.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QUERY_KEYS } from '../lib/queries';

const data = vi.hoisted(() => {
  const note = (id: string, chapter_id: string | null, text: string) => ({
    id, book_id: 'b1', user_id: 'user-1', chapter_id, kind: 'idea' as const, text,
    custom_label: null, custom_color: null, position: 0, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z',
  });
  return {
    book: { id: 'b1', user_id: 'user-1', title: 'Книга', genres: [] },
    chapters: [{ id: 'ch-1', book_id: 'b1', title: 'Начало', position: 0, status: 'draft', words: 1, created_at: '' }],
    notes: [note('n1', 'ch-1', 'Ключ под ковриком'), note('n2', null, 'Ёлка в прологе')],
  };
});

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
// Фоновое обновление запросов идёт в эти заглушки, а не в базу.
vi.mock('../lib/books', async (orig) => ({ ...(await orig<typeof import('../lib/books')>()), getBook: () => Promise.resolve(data.book) }));
vi.mock('../lib/chapters', async (orig) => ({ ...(await orig<typeof import('../lib/chapters')>()), listChaptersMeta: () => Promise.resolve(data.chapters) }));
vi.mock('../lib/notes', async (orig) => ({ ...(await orig<typeof import('../lib/notes')>()), fetchNotes: () => Promise.resolve(data.notes) }));
vi.mock('../lib/useNoteMutations', () => ({
  useNoteMutations: () => ({
    isSaving: false, onUpdate: vi.fn(), onDelete: vi.fn(), onReorder: vi.fn(),
    onAdd: (kind: string, text: string) => Promise.resolve({ id: 'new', kind, text, custom_label: null }),
  }),
}));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: false, loading: false }) }));
vi.mock('../components/Sidebar/SidebarFoot', () => ({ SidebarFoot: () => null }));
// jsdom не знает высоты контейнера: без подмены виртуальный список не рисует ни одной строки.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 172,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 172 })),
  }),
}));

import Notes from './Notes';

let root: Root;
let el: HTMLDivElement;
let client: QueryClient;

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(QUERY_KEYS.book('b1'), data.book);
  client.setQueryData(QUERY_KEYS.chapters('b1'), data.chapters);
  client.setQueryData(QUERY_KEYS.notes('b1'), data.notes);
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, { client },
        createElement(MemoryRouter, { initialEntries: ['/books/b1/notes'] },
          createElement(Routes, null, createElement(Route, { path: '/books/:id/notes', element: createElement(Notes) })))),
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  el.remove();
});

const cards = () => [...el.querySelectorAll('.note-card')].map((c) => c.querySelector('p')!.textContent);

async function search(value: string) {
  const input = el.querySelector<HTMLInputElement>('[aria-label="Поиск по заметкам"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Notes: поиск и глава', () => {
  it('ищет по тексту без учёта регистра и «ё»', async () => {
    expect(cards()).toHaveLength(2);
    await search('ЕЛКА');
    expect(cards()).toEqual(['Ёлка в прологе']);
    await search('дракон');
    expect(cards()).toEqual([]);
    expect(el.textContent).toContain('Ничего не нашлось');
  });

  it('название главы в карточке ведёт в эту главу', () => {
    const link = el.querySelector<HTMLAnchorElement>('.note-card a')!;
    expect(link.textContent).toBe('Начало');
    expect(link.getAttribute('href')).toBe('/books/b1/editor?chapter=ch-1');
  });

  const pressed = () => el.querySelector('.collection-filter[aria-pressed="true"]')!.textContent;
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

  async function addIdea(text: string) {
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!.click());
    const field = el.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Сохранить').click());
  }

  it('сброс пустого результата не теряет фокус: он в поиске или на «Все»', async () => {
    const press = (label: string) => act(async () => { button(label).focus(); button(label).click(); });
    await search('дракон');
    await press('Очистить поиск');
    expect(cards()).toHaveLength(2);
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Поиск по заметкам');
    await press('Вопрос');
    await press('Сбросить фильтр');
    expect(cards()).toHaveLength(2);
    expect(document.activeElement).toBe(button('Все'));
  });

  it('новая заметка другого типа сбрасывает фильтр, иначе её не видно', async () => {
    await act(async () => button('Вопрос').click());
    expect(pressed()).toBe('Вопрос');
    await addIdea('Письмо в часах');
    expect(pressed()).toBe('Все');
  });

  it('цвет своего типа назван цветом, а не готовым типом, и выбранный отмечен', async () => {
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!.click());
    await act(async () => button('+ Тип').click());
    const colors = () => [...el.querySelectorAll('[role="group"][aria-label="Цвет типа"] button')] as HTMLButtonElement[];
    const chosen = () => colors().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('aria-label'));
    expect(colors().map((b) => b.getAttribute('aria-label'))).toEqual(['Янтарный', 'Синий', 'Зелёный', 'Красный']);
    expect(chosen()).toEqual(['Янтарный']);
    await act(async () => colors()[2].click());
    expect(chosen()).toEqual(['Зелёный']);
    // Инлайновый outline прятал рамку фокуса с клавиатуры.
    expect(colors().every((b) => !b.style.outline)).toBe(true);
  });

  it('новая заметка, которой нет в результатах поиска, очищает поиск', async () => {
    await search('елка');
    await addIdea('Письмо в часах');
    expect(el.querySelector<HTMLInputElement>('[aria-label="Поиск по заметкам"]')!.value).toBe('');
  });

  it('фильтр и поиск остаются, если новая заметка под них подходит', async () => {
    await act(async () => button('Идея').click());
    await search('елка');
    await addIdea('Ёлка в финале');
    expect(pressed()).toBe('Идея');
    expect(el.querySelector<HTMLInputElement>('[aria-label="Поиск по заметкам"]')!.value).toBe('елка');
  });
});
