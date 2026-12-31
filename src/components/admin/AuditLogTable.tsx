import { fmtDate, type AuditEntry } from '../../lib/admin';

interface Props {
  entries: AuditEntry[];
  loading: boolean;
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: 12 }}>
      {children}
    </div>
  );
}

function formatPayload(entry: AuditEntry): string {
  if (!entry.payload) return '—';
  const p = entry.payload;
  if (entry.action === 'payment_received') return `${p.plan} — ${p.amount} ${p.currency ?? '₽'}`;
  if (entry.action === 'set_lifetime_slots') return `${p.old_value} → ${p.new_value} слотов`;
  if (entry.action === 'set_feature_flag') return `${p.key}: ${p.old_enabled} → ${p.new_enabled}`;
  if (entry.action === 'refund_needs_review') return `inv ${p.inv_id}: сверить возврат в ЛК Робокассы`;
  if (entry.action === 'refund_balance_insufficient') return `inv ${p.inv_id}: на балансе меньше ${p.amount} ₽`;
  if (entry.action === 'recurring_duplicate') return `inv ${p.inv_id}: дубль автосписания ${p.amount} ₽, Pro не продлён`;
  if (entry.action === 'duplicate_refunded') return `inv ${p.inv_id}: дубль ${p.amount} ₽ возвращён`;
  if (entry.action === 'duplicate_refund_manual') return `inv ${p.inv_id}: вернуть дубль ${p.amount} ₽ вручную (${p.reason})`;
  if (entry.action === 'payment_on_lifetime') return `inv ${p.inv_id}: вернуть вручную ${p.amount} ₽ (${p.plan} поверх Lifetime)`;
  if (entry.action === 'lifetime_oversold') return `inv ${p.inv_id}: Lifetime сверх лимита, ${p.amount} ₽`;
  if (entry.action === 'checkout_paid_not_activated') return `inv ${p.inv_id}: получено ${p.amount} ₽ (${p.plan}), тариф не включён`;
  if (entry.action === 'recurring_charge_unknown') {
    return `inv ${p.inv_id}: запрос не получил ответа за 15 с; исход выяснится при сверке (через ~20 ч)`;
  }
  if (entry.action === 'recurring_charge_failed') {
    const reason = p.reason === 'payments_insert_failed'
      ? 'не удалось записать платёж в базу'
      : p.response
        ? `Робокасса отклонила запрос: ${p.response}`
        : `ошибка запроса${p.error ? `: ${p.error}` : ''}`;
    return `inv ${p.inv_id}: ${reason}`;
  }
  const renewal = p.renewal_stopped ? ', автопродление снято' : '';
  return `${p.old_plan ?? p.email ?? '?'} → ${p.new_plan ?? p.days ?? '?'}${renewal}`;
}

export function AuditLogTable({ entries, loading }: Props) {
  return (
    <>
      <SectionTitle>Журнал действий администратора</SectionTitle>
      {loading ? (
        <div style={{ color: 'var(--ink-3)', fontSize: 'var(--fs-ui)' }}>Загрузка…</div>
      ) : entries.length === 0 ? (
        <div style={{ color: 'var(--ink-4)', fontSize: 'var(--fs-ui)', padding: '24px 0' }}>Пока нет записей</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--striped">
            <thead>
              <tr>
                <th scope="col" className="admin-th">Дата</th>
                <th scope="col" className="admin-th">Действие</th>
                <th scope="col" className="admin-th">Пользователь</th>
                <th scope="col" className="admin-th">Детали</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="admin-td admin-td--mono admin-td--nowrap">{fmtDate(entry.created_at)}</td>
                  <td className="admin-td admin-td--mono" style={{ color: 'var(--accent)', letterSpacing: '0.05em' }}>
                    {entry.action}
                  </td>
                  <td className="admin-td admin-td--ui">{entry.target_email ?? entry.target_user_id ?? '—'}</td>
                  <td className="admin-td admin-td--mono">{formatPayload(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
