// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { OfflineBanner } from './OfflineBanner';
import { FOREIGN_TEXT_EVENT } from '../lib/foreignText';
import { QUERY_KEYS } from '../lib/queries';

describe('сообщение о копии чужого варианта', () => {
  it('говорит, где копия, ведёт в заметки книги и закрывается', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const box = document.createElement('div');
    const root = createRoot(box);
    await act(async () => {
      root.render(<QueryClientProvider client={client}><MemoryRouter><OfflineBanner /></MemoryRouter></QueryClientProvider>);
    });
    expect(box.textContent).toBe('');

    await act(async () => {
      window.dispatchEvent(new CustomEvent(FOREIGN_TEXT_EVENT, { detail: { bookId: 'b1' } }));
    });

    expect(box.textContent).toContain('Тот вариант сохранён в «Заметках»');
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/books/b1/notes');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: QUERY_KEYS.notes('b1') });

    await act(async () => { box.querySelector<HTMLButtonElement>('button[aria-label="Скрыть уведомление"]')!.click(); });
    expect(box.textContent).toBe('');
    act(() => root.unmount());
  });
});
