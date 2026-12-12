// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Admin from './Admin';

// B-47: кнопка «Выйти» в админке неактивна, пока выход идёт, — двойной клик не запускает второй signOut.
const { auth, signOut } = vi.hoisted(() => {
  const signOut = vi.fn();
  return { signOut, auth: { signingOut: false } };
});
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: { id: 'admin' }, loading: false, signOut, signingOut: auth.signingOut }),
}));
vi.mock('../lib/useAdminData', () => ({
  useAdminData: () => ({
    stats: null, users: [], isAdmin: true, error: null, clearError: vi.fn(),
    auditLog: [], auditLoading: false, revenue: null, flags: [],
    planChanging: null, suspending: null, extending: null, slotsSaving: false, flagToggling: null, markingTest: null,
    loadAuditLog: vi.fn(), loadRevenue: vi.fn(), loadFlags: vi.fn(),
    handlePlanChange: vi.fn(), handleSuspend: vi.fn(), handleExtendPlan: vi.fn(), handleSaveSlots: vi.fn(),
    handleToggleFlag: vi.fn(), handleMarkTest: vi.fn(),
  }),
}));
vi.mock('../components/admin/UsersPanel', () => ({ UsersPanel: () => null }));
vi.mock('../components/admin/AuditLogTable', () => ({ AuditLogTable: () => null }));
vi.mock('../components/admin/PaymentsTable', () => ({ PaymentsTable: () => null }));
vi.mock('../components/admin/FinancesPanel', () => ({ FinancesPanel: () => null }));
vi.mock('../components/admin/FlagsTable', () => ({ FlagsTable: () => null }));
vi.mock('./AdminAnalytics', () => ({ default: () => null }));

async function renderAdmin() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><Admin /></MemoryRouter>));
  const button = [...host.querySelectorAll('button')].find((b) => /Выйти|Выходим/.test(b.textContent ?? ''))!;
  return { button, unmount: () => act(async () => root.unmount()) };
}

beforeEach(() => { signOut.mockReset(); auth.signingOut = false; });

it('выход запускается по клику', async () => {
  const { button, unmount } = await renderAdmin();
  expect(button.textContent).toBe('Выйти');
  expect(button.disabled).toBe(false);
  await act(async () => { button.click(); });
  expect(signOut).toHaveBeenCalledTimes(1);
  await unmount();
});

it('пока выход идёт, кнопка неактивна и показывает «Выходим…»', async () => {
  auth.signingOut = true;
  const { button, unmount } = await renderAdmin();
  expect(button.textContent).toBe('Выходим…');
  expect(button.disabled).toBe(true);
  await act(async () => { button.click(); });
  expect(signOut).not.toHaveBeenCalled();
  await unmount();
});
