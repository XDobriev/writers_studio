// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AuditLogTable } from './AuditLogTable';
import type { AuditEntry } from '../../lib/admin';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

const entry = (action: string, payload: Record<string, unknown>) =>
  ({ id: action, action, payload, created_at: '2026-12-08T10:00:00Z', target_user_id: 'u', target_email: null }) as unknown as AuditEntry;

// Платежи, требующие решения владельца: в строке должны быть счёт и сумма.
it('показывает счёт и сумму для платежа поверх Lifetime и Lifetime сверх лимита', () => {
  const html = renderToStaticMarkup(
    <AuditLogTable
      loading={false}
      entries={[
        entry('payment_on_lifetime', { inv_id: '71', amount: 4990, plan: 'lifetime' }),
        entry('lifetime_oversold', { inv_id: '72', amount: 4990 }),
      ]}
    />,
  );
  expect(html).toContain('inv 71: вернуть вручную 4990 ₽ (lifetime поверх Lifetime)');
  expect(html).toContain('inv 72: Lifetime сверх лимита, 4990 ₽');
});
