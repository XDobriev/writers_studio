// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AuditLogTable } from './AuditLogTable';
import type { AuditEntry } from '../../lib/admin';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

const entry = (action: string, payload: Record<string, unknown>) =>
  ({ id: action, action, payload, created_at: '2026-12-08T10:00:00Z', target_user_id: 'u', target_email: null }) as unknown as AuditEntry;

// Платежи, требующие решения владельца: в строке должны быть счёт и сумма.
it('показывает счёт и сумму для платежей, требующих решения владельца', () => {
  const html = renderToStaticMarkup(
    <AuditLogTable
      loading={false}
      entries={[
        entry('payment_on_lifetime', { inv_id: '71', amount: 4990, plan: 'lifetime' }),
        entry('lifetime_oversold', { inv_id: '72', amount: 4990 }),
        entry('checkout_paid_not_activated', { inv_id: '73', amount: 399, plan: 'pro' }),
      ]}
    />,
  );
  expect(html).toContain('inv 71: вернуть вручную 4990 ₽ (lifetime поверх Lifetime)');
  expect(html).toContain('inv 72: Lifetime сверх лимита, 4990 ₽');
  expect(html).toContain('inv 73: получено 399 ₽ (pro), тариф не включён');
});

it('у смены плана видно, что автопродление снято', () => {
  const html = renderToStaticMarkup(
    <AuditLogTable
      loading={false}
      entries={[
        entry('set_plan', { old_plan: 'pro', new_plan: 'free', renewal_stopped: true }),
        entry('set_plan', { old_plan: 'free', new_plan: 'lifetime', renewal_stopped: false }),
      ]}
    />,
  );
  expect(html).toContain('pro → free, автопродление снято');
  expect(html).toContain('free → lifetime<');
});

it('подписывает неизвестный исход списания', () => {
  const html = renderToStaticMarkup(
    <AuditLogTable loading={false} entries={[entry('recurring_charge_unknown', { inv_id: '81', attempt: 1, error: 'timeout' })]} />,
  );
  expect(html).toContain('inv 81: запрос не получил ответа за 15 с; исход выяснится при сверке (через ~20 ч)');
});

it('подписывает сбои списания читаемо, включая старые записи с error', () => {
  const html = renderToStaticMarkup(
    <AuditLogTable
      loading={false}
      entries={[
        entry('recurring_charge_failed', { inv_id: '82', reason: 'payments_insert_failed' }),
        entry('recurring_charge_failed', { inv_id: '83', response: 'ERROR: bad signature' }),
        entry('recurring_charge_failed', { inv_id: '84', error: 'network reset' }),
      ]}
    />,
  );
  expect(html).toContain('inv 82: не удалось записать платёж в базу');
  expect(html).toContain('inv 83: Робокасса отклонила запрос: ERROR: bad signature');
  expect(html).toContain('inv 84: ошибка запроса: network reset');
  expect(html).not.toContain('? → ?');
});

it('запись неизвестного исхода с пустым payload не роняет таблицу', () => {
  const html = renderToStaticMarkup(<AuditLogTable loading={false} entries={[entry('recurring_charge_unknown', {})]} />);
  expect(html).toContain('исход выяснится при сверке');
});
