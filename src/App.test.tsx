// @vitest-environment jsdom
// Адреса убранных страниц «Фокус» и «Сплит» ведут в редактор с той же главой.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ToEditor } from './App';

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } },
}));

function Address() {
  const { pathname, search } = useLocation();
  return <>{pathname + search}</>;
}

function redirected(from: string) {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(
    <MemoryRouter initialEntries={[from]}>
      <Routes>
        <Route path="/books/:id/focus" element={<ToEditor />} />
        <Route path="/books/:id/split" element={<ToEditor />} />
        <Route path="/books/:id/editor" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  ));
  const address = host.textContent;
  act(() => root.unmount());
  return address;
}

describe('старые адреса «Фокуса» и «Сплита»', () => {
  it.each([
    ['/books/b1/focus?chapter=c2', '/books/b1/editor?chapter=c2'],
    ['/books/b1/split?left=c2&right=c3', '/books/b1/editor?chapter=c2'],
    ['/books/b1/split', '/books/b1/editor'],
  ])('%s → %s', (from, to) => {
    expect(redirected(from)).toBe(to);
  });
});
