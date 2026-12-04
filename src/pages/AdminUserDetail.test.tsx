// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import AdminUserDetail from './AdminUserDetail';

const { rpc, admin } = vi.hoisted(() => ({ rpc: vi.fn(), admin: { id: 'admin' } }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: admin, loading: false }) }));
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }));

it.each([
  ['author@example.test', 'author@example.test'],
  ['vk-42@vk.local', 'ВКонтакте #42'],
  ['tg-42@telegram.local', 'Telegram #42'],
  [null, 'Пользователь'],
])('shows the account label and writer activity for %s', async (email, label) => {
  rpc.mockResolvedValueOnce({ data: {
    email,
    created_at: '2026-12-01T12:00:00Z',
    last_sign_in_at: '2026-12-04T12:00:00Z',
    writing_activity: [{ date: '2026-12-03', written_words: 120 }],
    books: [],
    plan_history: [],
  }, error: null });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/admin/users/target-id']}>
        <Routes><Route path="/admin/users/:userId" element={<AdminUserDetail />} /></Routes>
      </MemoryRouter>,
    ));
    expect(rpc).toHaveBeenLastCalledWith('get_admin_user_detail', { target_user_id: 'target-id' });
    expect(host.querySelector('h1')?.textContent).toBe(label);
    expect(host.querySelectorAll('button')).toHaveLength(label === 'author@example.test' ? 1 : 0);
    expect(host.textContent).toContain('Последний вход');
    expect(host.querySelector('td:last-child')?.textContent).toBe('120');
    expect(host.textContent).toContain('Журнал аудита');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
