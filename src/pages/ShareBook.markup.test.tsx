// @vitest-environment jsdom
// Страница общей ссылки показывает только разметку редактора глав.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ShareBook from './ShareBook';

const content = '<style>body{display:none}</style>'
  + '<form action="https://example.com/"><input type="password"><button>Кнопка</button></form>'
  + '<p style="text-align: center; position: fixed">Начало главы</p>';

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => ({
      data: { book: { title: 'Книга' }, chapters: [{ id: 'c1', title: 'Глава', position: 0, content, words: 2 }] },
      error: null,
    })),
  },
}));
vi.mock('../lib/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

afterEach(() => { document.body.innerHTML = ''; });

describe('страница общей ссылки', () => {
  it('не выводит формы и чужое оформление из текста главы', async () => {
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/share/t']}>
          <Routes><Route path="/share/:token" element={<ShareBook />} /></Routes>
        </MemoryRouter>,
      );
    });

    const text = container.querySelector('.tiptap')!;
    expect(text.textContent).toContain('Начало главы');
    expect(text.querySelector('style, form, input, button')).toBeNull();
    expect(text.querySelector('p')?.getAttribute('style')).toBe('text-align: center;');
    act(() => root.unmount());
  });
});
