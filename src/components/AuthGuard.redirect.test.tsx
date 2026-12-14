// @vitest-environment jsdom
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './AuthGuard';

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ session: null, initializing: false, sessionExpired: false, clearSessionExpired: vi.fn() }),
}));

// Уходящая страница из App.tsx: пока идёт анимация выхода, она смонтирована со СТАРЫМ адресом
// и перерисовывается при каждой смене настоящего.
function LeavingPage() {
  const current = useLocation();
  const [leaving] = useState(current);
  return (
    <Routes location={leaving}>
      <Route path="/books" element={<AuthGuard>книги</AuthGuard>} />
    </Routes>
  );
}

describe('AuthGuard: редирект на вход с уходящей страницы', () => {
  // Safari бросает SecurityError после 100 вызовов replaceState за 10 секунд.
  it('переписывает историю один раз, а не по кругу', async () => {
    window.history.replaceState(null, '', '/books');
    const replace = vi.spyOn(window.history, 'replaceState');
    const root = createRoot(document.createElement('div'));
    root.render(<BrowserRouter><LeavingPage /></BrowserRouter>);
    await new Promise((resolve) => setTimeout(resolve, 300));
    root.unmount();
    expect(window.location.pathname).toBe('/login');
    expect(window.history.state.usr).toEqual({ from: '/books' });
    expect(replace.mock.calls.length).toBeLessThan(5);
  });
});
