import { useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useAdminData } from '../lib/useAdminData';
import { TAB_LABELS, type Tab } from '../lib/admin';
import { ErrorBanner } from '../components/ErrorBanner';
import { LogoMark } from '../components/LogoMark';
import { AuditLogTable } from '../components/admin/AuditLogTable';
import { PaymentsTable } from '../components/admin/PaymentsTable';
import { FinancesPanel } from '../components/admin/FinancesPanel';
import { FlagsTable } from '../components/admin/FlagsTable';
import { UsersPanel } from '../components/admin/UsersPanel';
import AdminAnalytics, { type TopUser } from './AdminAnalytics';

const tabKeys = Object.keys(TAB_LABELS) as Tab[];

export default function Admin() {
  const { user, loading, signOut, signingOut } = useAuth();
  const [tab, setTab] = useState<Tab>('users');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const {
    stats, users, isAdmin, error, clearError,
    auditLog, auditLoading, revenue, flags,
    planChanging, suspending, extending, slotsSaving, flagToggling, markingTest,
    loadAuditLog, loadRevenue, loadFlags,
    handlePlanChange, handleSuspend, handleExtendPlan, handleSaveSlots,
    handleToggleFlag, handleMarkTest,
  } = useAdminData(user ?? null);

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (isAdmin === null) return null;
  if (isAdmin === false) return <Navigate to="/books" replace />;

  const handleTabChange = (next: Tab) => {
    setTab(next);
    clearError();
    if (next === 'audit' || next === 'payments') loadAuditLog();
    if (next === 'finances') loadRevenue();
    if (next === 'flags') loadFlags();
  };

  const top10: TopUser[] = [...(users ?? [])]
    .sort((a, b) => b.words_total - a.words_total)
    .slice(0, 10)
    .map((u) => ({ email: u.email, words_total: Number(u.words_total) }));

  // Скрываем записи тест-пользователей (is_test) из журнала и платежей.
  const visibleLog = (auditLog ?? []).filter((e) => !e.is_test);
  const payments = visibleLog.filter((e) => e.action === 'payment_received');

  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <div className="admin-header">
        <Link to="/books" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
          <LogoMark size={18} />
          <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>
        <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)', letterSpacing: '0.06em' }}>/</span>
        <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)' }}>admin</span>
        <span style={{ flex: 1 }} />
        <Link to="/books" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'none' }}>← к полке</Link>
        <button
          onClick={() => void signOut()}
          disabled={signingOut}
          style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)', background: 'none', border: 'none', cursor: signingOut ? 'default' : 'pointer', padding: '4px 8px', borderRadius: 'var(--r-1)' }}
        >
          {signingOut ? 'Выходим…' : 'Выйти'}
        </button>
      </div>

      <div className="admin-main">
        {error && <ErrorBanner message={error} onDismiss={clearError} style={{ marginBottom: 20 }} />}

        <h1 style={{ font: '600 var(--fs-display-sm) var(--font-serif)', letterSpacing: '-0.01em', marginBottom: 20 }}>Панель администратора</h1>

        <div role="tablist" aria-label="Разделы панели администратора" className="admin-tab-bar">
          {tabKeys.map((t, i) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              tabIndex={tab === t ? 0 : -1}
              ref={el => { tabRefs.current[i] = el; }}
              onClick={() => handleTabChange(t)}
              onKeyDown={(e) => {
                let next: number | null = null;
                if (e.key === 'ArrowRight') next = (i + 1) % tabKeys.length;
                else if (e.key === 'ArrowLeft') next = (i - 1 + tabKeys.length) % tabKeys.length;
                else if (e.key === 'Home') next = 0;
                else if (e.key === 'End') next = tabKeys.length - 1;
                if (next !== null) {
                  e.preventDefault();
                  handleTabChange(tabKeys[next]);
                  tabRefs.current[next]?.focus();
                }
              }}
              className={`admin-tab${tab === t ? ' admin-tab--on' : ''}`}
            >
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>

        {tab === 'analytics' && <AdminAnalytics topUsers={top10} />}

        {tab === 'audit' && (
          <AuditLogTable entries={visibleLog} loading={auditLoading} />
        )}

        {tab === 'payments' && (
          <PaymentsTable payments={payments} loading={auditLoading} />
        )}

        {tab === 'finances' && <FinancesPanel revenue={revenue} />}

        {tab === 'flags' && flags !== null && (
          <FlagsTable flags={flags} flagToggling={flagToggling} onToggle={handleToggleFlag} />
        )}
        {tab === 'flags' && flags === null && (
          <div style={{ color: 'var(--ink-3)', fontSize: 'var(--fs-ui)' }}>Загрузка…</div>
        )}

        {tab === 'users' && (
          <UsersPanel
            stats={stats}
            users={users}
            planChanging={planChanging}
            suspending={suspending}
            extending={extending}
            markingTest={markingTest}
            slotsSaving={slotsSaving}
            onPlanChange={handlePlanChange}
            onSuspend={handleSuspend}
            onExtendPlan={handleExtendPlan}
            onMarkTest={handleMarkTest}
            onSaveSlots={handleSaveSlots}
          />
        )}
      </div>
    </div>
  );
}
