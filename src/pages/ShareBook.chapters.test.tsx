// @vitest-environment jsdom
// Главы на странице общей ссылки: на телефоне список не отнимает ширину у текста,
// а выбранная глава открывается с начала, а не там, где была прокрутка прошлой.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShareBook from './ShareBook';

const layout = vi.hoisted(() => ({ isMobile: true }));
const shared = vi.hoisted(() => ({ bookId: 'b1', second: '' as string | null }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => layout }));
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => ({
      data: {
        book: { id: shared.bookId, title: 'Книга' },
        chapters: [
          { id: 'c1', title: 'Первая', position: 0, content: '<p>Начало</p>', words: 1 },
          { id: 'c2', title: '', position: 1, content: shared.second, words: 1 },
        ],
      },
      error: null,
    })),
  },
}));
vi.mock('../lib/usePageMeta', () => ({ usePageMeta: () => {} }));

let root: Root;
async function render(isMobile: boolean) {
  layout.isMobile = isMobile;
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/share/t']}>
        <Routes><Route path="/share/:token" element={<ShareBook />} /></Routes>
      </MemoryRouter>,
    );
  });
  return container;
}

const scrollTo = vi.fn();
beforeEach(() => { localStorage.clear(); shared.bookId = 'b1'; shared.second = '<p>Продолжение</p>'; scrollTo.mockClear(); vi.stubGlobal('scrollTo', scrollTo); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); act(() => root.unmount()); document.body.innerHTML = ''; });

describe('главы на странице общей ссылки', () => {
  it('на телефоне выбираются из списка над текстом', async () => {
    const container = await render(true);
    const select = container.querySelector<HTMLSelectElement>('nav select')!;
    expect(container.querySelector('nav button')).toBeNull();
    expect([...select.options].map(o => o.textContent)).toEqual(['1. Первая', '2. Без названия']);

    act(() => { select.value = 'c2'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.querySelector('.tiptap')!.textContent).toBe('Продолжение');
  });

  it.each(['', '<p></p>', null])('в главе нет текста (%j): страница говорит об этом, а не выглядит недогруженной', async (content) => {
    shared.second = content;
    const container = await render(true);
    expect(container.textContent).not.toContain('пока нет текста');
    act(() => [...container.querySelectorAll('button')].find(b => b.textContent!.includes('Следующая'))!.click());
    expect(container.querySelector('main')!.textContent).toContain('В этой главе пока нет текста.');
    expect(container.querySelector('.tiptap')).toBeNull();
  });

  it('на компьютере остаются колонкой кнопок', async () => {
    const container = await render(false);
    expect(container.querySelector('nav select')).toBeNull();
    expect(container.querySelectorAll('nav button')).toHaveLength(2);
  });

  it('логотип в шапке назван для программ чтения с экрана, мелкие ссылки удобно нажать пальцем', async () => {
    const container = await render(true);
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href="/"]')];
    expect(links.map((a) => a.getAttribute('aria-label') ?? a.textContent)).toEqual(['Авторская студия', 'Открыть студию', 'Авторской студии']);
    expect(links.every((a) => a.classList.contains('tap-area'))).toBe(true);
  });

  it('открываются с начала: из списка и кнопками под текстом', async () => {
    const container = await render(false);
    const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent!.includes(text))!;
    for (const [name, text] of [['Следующая', 'Продолжение'], ['Предыдущая', 'Начало'], ['Без названия', 'Продолжение']]) {
      scrollTo.mockClear();
      act(() => button(name).click());
      expect(container.querySelector('.tiptap')!.textContent).toBe(text);
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    }
  });

  describe('книга открывается на главе, где читатель остановился', () => {
    const text = (container: HTMLElement) => container.querySelector('.tiptap')!.textContent;
    const next = (container: HTMLElement) => [...container.querySelectorAll('button')].find(b => b.textContent!.includes('Следующая'))!;
    async function reopen() {
      act(() => root.unmount());
      document.body.innerHTML = '';
      return render(true);
    }

    it('после перезагрузки страницы', async () => {
      const first = await render(true);
      expect(text(first)).toBe('Начало');
      act(() => next(first).click());

      const again = await reopen();
      expect(text(again)).toBe('Продолжение');
      expect(again.querySelector<HTMLSelectElement>('nav select')!.value).toBe('c2');
    });

    it('другая книга начинается с первой главы', async () => {
      const first = await render(true);
      act(() => next(first).click());
      shared.bookId = 'b2';
      expect(text(await reopen())).toBe('Начало');
    });

    it('автор удалил эту главу: открывается первая', async () => {
      localStorage.setItem('sharedChapter_b1', 'удалённая');
      expect(text(await render(true))).toBe('Начало');
    });

    it('токен ссылки на устройстве не остаётся', async () => {
      const container = await render(true);
      act(() => next(container).click());
      expect(Object.entries(localStorage)).toEqual([['sharedChapter_b1', 'c2']]);
    });

    it('браузер не даёт хранилище: книга читается, главы листаются', async () => {
      const denied = () => { throw new DOMException('denied', 'SecurityError'); };
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
      const container = await render(true);
      expect(text(container)).toBe('Начало');
      act(() => next(container).click());
      expect(text(container)).toBe('Продолжение');
    });
  });
});
