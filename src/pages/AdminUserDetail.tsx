import { useEffect, useState } from 'react';
import { Link, useParams, Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { displayEmail, fmtNum } from '../lib/admin';
import { supabase } from '../lib/supabase';
import { LogoMark } from '../components/LogoMark';
import { useErrorState } from '../lib/useErrorState';
import { parseLocalISODate } from '../lib/useLocalDateKey';
import { ErrorBanner } from '../components/ErrorBanner';

interface BookSummary {
  id: string;
  title: string;
  chapters_count: number;
  words_total: number;
}

interface PlanHistoryEntry {
  action: string;
  payload: Record<string, string> | null;
  created_at: string;
}

interface UserDetail {
  email: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  writing_activity?: { date: string; written_words: number }[];
  books: BookSummary[];
  plan_history: PlanHistoryEntry[];
}

function fmtDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtWords(n: number): string {
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} тыс`;
  return String(n);
}

function formatHistoryDetail(action: string, payload: Record<string, string> | null): string {
  if (!payload) return '—';
  if (action === 'extend_plan') return `+${payload.days}д → до ${payload.new_expires_at ? fmtDate(payload.new_expires_at) : '?'}`;
  if (action === 'payment_received') return `${payload.plan} — ${payload.amount} ${payload.currency}`;
  if (payload.old_plan) return `${payload.old_plan} → ${payload.new_plan}${payload.renewal_stopped ? ', автопродление снято' : ''}`;
  if (payload.email) return payload.email;
  return JSON.stringify(payload);
}

const thStyle: React.CSSProperties = {
  padding: '10px 16px',
  textAlign: 'left',
  font: '500 var(--fs-meta) var(--font-mono)',
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: 'var(--ink-3)',
};

const sectionTitleStyle: React.CSSProperties = {
  font: '500 var(--fs-meta) var(--font-mono)',
  letterSpacing: '0.14em',
  textTransform: 'uppercase',
  color: 'var(--accent)',
  margin: '0 0 12px',
};

export default function AdminUserDetail() {
  const { userId } = useParams<{ userId: string }>();
  return <UserDetailPage key={userId} userId={userId} />;
}

function UserDetailPage({ userId }: { userId: string | undefined }) {
  const { user, loading } = useAuth();
  const { error, setError } = useErrorState();
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const userEmail = detail?.email;

  useEffect(() => {
    if (!user || !userId) return;
    let cancelled = false;
    supabase.rpc('get_admin_user_detail', { target_user_id: userId }).then(({ data, error: err }) => {
      if (cancelled) return;
      if (err?.code === '42501') { setIsAdmin(false); return; }
      setIsAdmin(true);
      if (err) { setError(err.message); return; }
      if (data === null) { setError('Пользователь не найден.'); return; }
      setDetail(data as unknown as UserDetail);
    });
    return () => { cancelled = true; };
  }, [user, userId, setError]);

  const handleResetPassword = async () => {
    if (!userEmail) return;
    setResetting(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(userEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (err) setError(err.message);
    else setResetDone(true);
    setResetting(false);
  };

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (isAdmin === null) return null;
  if (isAdmin === false) return <Navigate to="/books" replace />;

  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <div style={{ height: 56, display: 'flex', alignItems: 'center', padding: '0 32px', gap: 12, borderBottom: '1px solid var(--border-soft)', background: 'var(--bg-deep)' }}>
        <Link to="/books" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
          <LogoMark size={18} />
          <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>
        <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)' }}>/</span>
        <Link to="/admin" style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)', textDecoration: 'none' }}>admin</Link>
        <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)' }}>/</span>
        <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.08em', color: 'var(--ink-2)' }}>пользователь</span>
      </div>

      <div style={{ padding: '36px 40px', maxWidth: 900 }}>
        {error && (
          <ErrorBanner message={error} style={{ marginBottom: 20 }} />
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 16, marginBottom: 32 }}>
          <h1 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em', margin: 0, overflowWrap: 'anywhere' }}>
            {userEmail ? displayEmail(userEmail) : 'Пользователь'}
          </h1>
          {userEmail && !userEmail.endsWith('.local') && (
            <button
              onClick={handleResetPassword}
              disabled={resetting || resetDone}
              style={{ font: '400 var(--fs-sm) var(--font-ui)', color: resetDone ? 'var(--ink-3)' : 'var(--accent)', background: 'none', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-6)', padding: '4px 12px', cursor: resetting || resetDone ? 'default' : 'pointer' }}
            >
              {resetDone ? 'Письмо отправлено' : resetting ? '…' : 'Сбросить пароль'}
            </button>
          )}
        </div>

        {detail === null ? (
          !error && <div style={{ color: 'var(--ink-3)', fontSize: 'var(--fs-ui)' }}>Загрузка…</div>
        ) : (
          <>
            {detail.writing_activity && (
              <section aria-labelledby="user-activity" style={{ marginBottom: 36 }}>
                <h2 id="user-activity" style={sectionTitleStyle}>Активность пользователя</h2>
                <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 16px', margin: '0 0 16px', fontSize: 'var(--fs-ui)' }}>
                  <dt>Регистрация</dt>
                  <dd style={{ margin: 0 }}>{detail.created_at ? fmtDate(detail.created_at) : '—'}</dd>
                  <dt>Последний вход</dt>
                  <dd style={{ margin: 0 }}>{detail.last_sign_in_at ? fmtDate(detail.last_sign_in_at) : '—'}</dd>
                </dl>
                {detail.writing_activity.length === 0 ? (
                  <div style={{ color: 'var(--ink-4)', fontSize: 'var(--fs-ui)' }}>За последние 30 дней нет записей о написанных словах</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-ui)' }}>
                    <caption style={{ textAlign: 'left', color: 'var(--ink-2)', marginBottom: 4 }}>Письмо за последние 30 дней</caption>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-soft)' }}>
                        <th scope="col" style={thStyle}>Дата</th>
                        <th scope="col" style={thStyle}>Написано слов</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.writing_activity.map(({ date, written_words }) => (
                        <tr key={date} style={{ borderBottom: '1px solid var(--border-soft)' }}>
                          <td style={{ padding: '10px 16px' }}>{fmtDate(parseLocalISODate(date))}</td>
                          <td style={{ padding: '10px 16px' }}>{fmtNum(written_words)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            )}
            <h2 style={sectionTitleStyle}>Книги ({detail.books.length})</h2>
            {detail.books.length === 0 ? (
              <div style={{ color: 'var(--ink-4)', fontSize: 'var(--fs-ui)', marginBottom: 32 }}>Нет книг</div>
            ) : (
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-10)', overflow: 'hidden', marginBottom: 36 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-soft)' }}>
                      {(['Название', 'Глав', 'Слов'] as const).map((h) => (
                        <th key={h} scope="col" style={thStyle}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.books.map((b, i) => (
                      <tr key={b.id} style={{ borderBottom: i < detail.books.length - 1 ? '1px solid var(--border-soft)' : 'none' }}>
                        <td style={{ padding: '10px 16px', font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink)' }}>{b.title || '(без названия)'}</td>
                        <td style={{ padding: '10px 16px', font: '400 var(--fs-sm) var(--font-mono)', color: 'var(--ink-2)' }}>{b.chapters_count}</td>
                        <td style={{ padding: '10px 16px', font: '400 var(--fs-sm) var(--font-mono)', color: 'var(--ink-2)' }}>{fmtWords(Number(b.words_total))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h2 style={sectionTitleStyle}>Журнал аудита</h2>
            {detail.plan_history.length === 0 ? (
              <div style={{ color: 'var(--ink-4)', fontSize: 'var(--fs-ui)' }}>Для этого пользователя пока нет записей аудита</div>
            ) : (
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-10)', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-soft)' }}>
                      {(['Дата', 'Действие', 'Детали'] as const).map((h) => (
                        <th key={h} scope="col" style={thStyle}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.plan_history.map((e, i) => (
                      <tr key={i} style={{ borderBottom: i < detail.plan_history.length - 1 ? '1px solid var(--border-soft)' : 'none' }}>
                        <td style={{ padding: '10px 16px', font: '400 var(--fs-sm) var(--font-mono)', color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>{fmtDate(e.created_at)}</td>
                        <td style={{ padding: '10px 16px', font: '500 var(--fs-sm) var(--font-mono)', color: 'var(--accent)', letterSpacing: '0.05em' }}>{e.action}</td>
                        <td style={{ padding: '10px 16px', font: '400 var(--fs-sm) var(--font-mono)', color: 'var(--ink-2)' }}>
                          {formatHistoryDetail(e.action, e.payload)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
