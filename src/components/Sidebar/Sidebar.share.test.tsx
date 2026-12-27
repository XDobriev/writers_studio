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
    client = new QueryClient();
    render(BOOK);
  });

  let client: QueryClient;
  const render = (book: Book) => {
    act(() => {
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(MemoryRouter, null, createElement(Sidebar, { book })),
        ),
      );
    });
  };

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const button = (text: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;

  const click = async (text: string) => {
    await act(async () => { button(text)!.click(); });
  };

  const linkField = () => container.querySelector<HTMLInputElement>('.sb-share-link input');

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

  it('браузер не дал буфер обмена: «Скопировано» не пишем и ошибка не остаётся необработанной', async () => {
    // vitest роняет прогон на необработанном отклонении, отдельной проверки на это не нужно.
    writeText.mockRejectedValueOnce(new Error('Write permission denied'));
    await click('Поделиться');
    await click('Создать ссылку');

    expect(button('🔗 Ссылка')).toBeTruthy();
    expect(button('✓ Скопировано')).toBeUndefined();
    expect(linkField()?.value).toMatch(/\/share\/.+/);

    await click('🔗 Ссылка');
    expect(button('✓ Скопировано')).toBeTruthy();
    expect(linkField()).toBeNull();
  });

  it('буфера обмена нет совсем: ссылка создана, её видно, ошибки создания нет', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await click('Поделиться');
    await click('Создать ссылку');

    expect(linkField()?.value).toMatch(/\/share\/.+/);
    expect(container.textContent).not.toContain('Не удалось создать ссылку');
  });

  it('после отзыва нескопированная ссылка исчезает', async () => {
    render({ ...BOOK, share_token: 'token' });
    writeText.mockRejectedValueOnce(new Error('Write permission denied'));
    await click('🔗 Ссылка');
    expect(linkField()?.value).toContain('/share/token');
    await click('Отозвать');
    await click('Отозвать доступ');
    expect(linkField()).toBeNull();
  });

  it('окно отзыва не обещает закрыть уже открытую страницу', async () => {
    render({ ...BOOK, share_token: 'token' });
    await click('Отозвать');

    // Страница читателя загружает книгу один раз: открытая вкладка текст не теряет (T-39).
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('уже открыл');
    expect(dialog?.textContent).toContain('до перезагрузки');
    expect(dialog?.textContent).not.toContain('потеряют доступ');
  });

  it('пока сервер не подтвердил отзыв, «Поделиться» не появляется', async () => {
    await click('Поделиться');
    await click('Создать ссылку');
    render({ ...BOOK, share_token: 'token' });
    let confirm!: () => void;
    update.mockImplementationOnce(() => new Promise<void>((resolve) => { confirm = resolve; }));
    await click('Отозвать');
    await click('Отозвать доступ');
    // Оптимистичное обновление книги в кэше приходит раньше ответа сервера.
    render({ ...BOOK, share_token: null });

    expect(button('Поделиться')).toBeUndefined();
    expect(button('Отзываем доступ…')).toBeTruthy();

    await act(async () => { confirm(); });
    expect(button('Поделиться')).toBeTruthy();
  });
});
