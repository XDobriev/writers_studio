// @vitest-environment jsdom
// Синопсис на доске глав: набранное не пропадает, чем бы правка ни закончилась.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const data = vi.hoisted(() => ({ book: undefined as unknown, chapters: undefined as unknown, onPatch: vi.fn(async () => true) }));

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: data.book }),
  useChapters: () => ({ data: data.chapters, error: null }),
  useCharacters: () => ({ data: [] }),
  useAllCharacters: () => ({ data: [] }),
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => ({ onPatch: data.onPatch }) }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => '', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/TrashDialog', () => ({ TrashDialog: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({
  WithMode: ({ children }: { children: ReactNode }) => children,
  Sidebar: ({ subtitle, children }: { subtitle?: string; children?: ReactNode }) =>
    createElement('aside', null, createElement('div', { className: 'test-subtitle' }, subtitle), children),
}));

import Corkboard from './Corkboard';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  data.onPatch.mockClear();
  data.book = { id: 'b1', title: 'Книга', words: 12, goal: 0 };
  data.chapters = [{ id: 'c1', title: 'Глава 1', words: 12, status: 'draft', position: 0, synopsis: 'Было', type: 'chapter' }];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function show() {
  act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Corkboard) })))),
  ));
}

const edit = (value?: string) => {
  act(() => host.querySelector<HTMLElement>('[title="Нажмите, чтобы редактировать синопсис"]')!.click());
  const field = host.querySelector('textarea')!;
  if (value !== undefined) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  return field;
};
const press = (field: HTMLElement, init: KeyboardEventInit) =>
  act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); });

describe('доска: правка синопсиса', () => {
  it.each([['Escape', { key: 'Escape' }], ['Ctrl+Enter', { key: 'Enter', ctrlKey: true }]])('%s сохраняет набранное один раз', (_name, init) => {
    show();
    press(edit('Новый синопсис'), init);
    expect(host.querySelector('textarea')).toBeNull();
    expect(data.onPatch.mock.calls).toEqual([['c1', { synopsis: 'Новый синопсис' }]]);
  });

  it('сервер отказал: набранное остаётся в карточке, фокус не отбирается, «Повторить» отправляет снова', async () => {
    data.onPatch.mockResolvedValueOnce(false);
    show();
    const field = edit('Новый синопсис');
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })); });
    expect(host.querySelector('textarea')!.value).toBe('Новый синопсис');
    expect(document.activeElement).not.toBe(host.querySelector('textarea'));
    expect(host.querySelector('.cork-card__unsaved')!.textContent).toContain('Не сохранено');

    // Уход с доски и возвращение: текст на месте.
    act(() => root.unmount());
    root = createRoot(host);
    show();
    expect(host.querySelector('textarea')!.value).toBe('Новый синопсис');

    await act(async () => { host.querySelector<HTMLElement>('.cork-card__unsaved button')!.click(); });
    expect(data.onPatch.mock.calls).toEqual([['c1', { synopsis: 'Новый синопсис' }], ['c1', { synopsis: 'Новый синопсис' }]]);
    expect(host.querySelector('textarea')).toBeNull();
  });

  it.each([['Escape', { key: 'Escape' }], ['Ctrl+Enter', { key: 'Enter', ctrlKey: true }]])('%s: фокус остаётся на синопсисе этой карточки', (_name, init) => {
    show();
    press(edit('Новый синопсис'), init);
    expect(document.activeElement?.className).toBe('cork-card__synopsis');
    // Клавиша ещё зажата: её повтор не открывает правку снова.
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(held); });
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('щелчок мимо фокус на карточку не возвращает', () => {
    show();
    const field = edit('Новый синопсис');
    act(() => field.blur());
    expect(host.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('сервер отказал: фокус на «Повторить», после удачного повтора — снова на синопсисе', async () => {
    data.onPatch.mockResolvedValueOnce(false);
    show();
    const field = edit('Новый синопсис');
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })); });
    const retry = host.querySelector<HTMLElement>('.cork-card__unsaved button')!;
    expect(document.activeElement).toBe(retry);
    await act(async () => { retry.click(); });
    expect(document.activeElement?.className).toBe('cork-card__synopsis');
  });

  it('поле растёт вместе с текстом', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: HTMLElement) { return this instanceof HTMLTextAreaElement ? this.value.length : 0; });
    show();
    expect(edit('а'.repeat(142)).style.height).toBe('142px');
    height.mockRestore();
  });

  it('щелчок мимо: текст записан сразу, а поле закрывается после щелчка', async () => {
    show();
    const field = edit('Новый синопсис');
    // Закройся поле уже по нажатию, строка карточек сжалась бы и щелчок попал бы мимо цели.
    act(() => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    act(() => { field.blur(); });
    expect(data.onPatch.mock.calls).toEqual([['c1', { synopsis: 'Новый синопсис' }]]);
    expect(host.querySelector('textarea')).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      document.body.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(host.querySelector('textarea')).toBeNull();
    expect(data.onPatch).toHaveBeenCalledTimes(1);
  });

  it('Escape без правки ничего не отправляет', () => {
    show();
    press(edit(), { key: 'Escape' });
    expect(host.querySelector('textarea')).toBeNull();
    expect(data.onPatch).not.toHaveBeenCalled();
  });
});
