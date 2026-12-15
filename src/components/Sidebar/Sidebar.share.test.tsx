// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Sidebar } from './Sidebar';
import type { Book } from '../../lib/supabase';

const update = vi.fn(async () => {});

vi.mock('../../lib/useBookMutations', () => ({
  useBookMutations: () => ({ update }),
}));
vi.mock('../../lib/useFeatureFlag', () => ({
  useFeatureFlag: () => ({ enabled: true, loading: false }),
}));
vi.mock('../../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../../lib/auth')>()),
  useAuth: () => ({ user: { id: 'owner' } }),
}));
vi.mock('../../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../../lib/queries')>()),
  useProfile: () => ({ data: null }),
}));
vi.mock('./SidebarFoot', () => ({ SidebarFoot: () => null }));

const BOOK = { id: 'b1', user_id: 'owner', title: 'Книга', author: 'Автор', share_token: null } as unknown as Book;

describe('Sidebar — публичная ссылка', () => {
  let root: Root;
  let container: HTMLDivElement;
  const writeText = vi.fn(async () => {});

  beforeEach(() => {
    update.mockClear();
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(MemoryRouter, null, createElement(Sidebar, { book: BOOK })),
        ),
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const button = (text: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;

  const click = async (text: string) => {
    await act(async () => { button(text)!.click(); });
  };

  it('«Поделиться» сначала объясняет, кто увидит книгу, и ничего не публикует', async () => {
    await click('Поделиться');

    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('любой, у кого есть ссылка');
    expect(dialog?.textContent).toContain('все главы');
    expect(update).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('«Отмена» оставляет книгу закрытой', async () => {
    await click('Поделиться');
    await click('Отмена');

    expect(update).not.toHaveBeenCalled();
    expect(button('Поделиться')).toBeTruthy();
  });

  it('«Создать ссылку» публикует книгу и копирует ссылку', async () => {
    await click('Поделиться');
    await click('Создать ссылку');

    expect(update).toHaveBeenCalledWith('b1', { share_token: expect.any(String) });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/share/'));
    expect(button('Отозвать')).toBeTruthy();
  });
});
