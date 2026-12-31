import { useState } from 'react';
import { Link } from 'react-router-dom';
import { displayEmail, fmtDate } from '../../lib/admin';
import { isFirstWeek, LEAD_STEPS, leadChannel, leadCountry, leadsSince, summarizeLeads, WORK_STEPS, type AdminLead, type WorkCount } from '../../lib/leads';

const PERIODS = [
  { days: 30, label: '30 дней' },
  { days: 90, label: '90 дней' },
  { days: null, label: 'Всё время' },
];
const LIST_LIMIT = 50;
const LIST_COLUMNS = ['Кто', 'Дата', 'Канал', 'Кампания', 'Первая страница', 'Страна, примерно', 'Дошёл до'];

const card: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-10)', overflowX: 'auto' };
const table: React.CSSProperties = { width: '100%', borderCollapse: 'collapse' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', whiteSpace: 'nowrap', font: '500 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', borderBottom: '1px solid var(--border-soft)' };
const td: React.CSSProperties = { padding: '9px 12px', whiteSpace: 'nowrap', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-2)', borderBottom: '1px solid var(--border-soft)' };
const num: React.CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const note: React.CSSProperties = { font: '400 var(--fs-sm)/1.6 var(--font-ui)', color: 'var(--ink-3)' };

function workCell({ done, of, waiting }: WorkCount): string {
  if (waiting === undefined) return done > 0 ? `${done} · ${Math.round((done / of) * 100)}%` : '0';
  if (of === 0) return '—';
  return `${done} из ${of}${waiting > 0 ? ` · ждём ${waiting}` : ''}`;
}

export function LeadsPanel({ data }: { data: AdminLead[] | null }) {
  const [days, setDays] = useState<number | null>(30);
  const [now] = useState(() => Date.now());

  if (data == null) return <div style={note}>Загрузка…</div>;

  const leads = leadsSince(data, days, now);
  const summary = summarizeLeads(leads, now);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div role="group" aria-label="Период" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {PERIODS.map((p) => (
          <button key={p.label} type="button" className={`btn btn--sm${days === p.days ? ' btn--primary' : ''}`} aria-pressed={days === p.days} onClick={() => setDays(p.days)}>
            {p.label}
          </button>
        ))}
      </div>

      {leads.length === 0 ? (
        <div style={{ ...card, ...note, padding: '20px 24px' }}>За этот период регистраций не было</div>
      ) : (
        <>
          <div style={card} role="region" aria-label="Шаги по каналам" tabIndex={0}>
            <table style={table}>
              <thead>
                <tr>
                  <th scope="col" style={th}>Канал</th>
                  <th scope="col" style={{ ...th, ...num }}>Регистрации</th>
                  {LEAD_STEPS.map((s) => <th key={s.key} scope="col" style={{ ...th, ...num }}>{s.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {summary.map((row, i) => (
                  <tr key={row.channel}>
                    <th scope="row" style={{ ...td, textAlign: 'left', fontWeight: i === 0 ? 600 : 400 }}>{row.channel}</th>
                    <td style={{ ...td, ...num }}>{row.total}</td>
                    {LEAD_STEPS.map(({ key }) => {
                      const { done, of } = row.steps[key];
                      return (
                        <td key={key} style={{ ...td, ...num, color: done > 0 ? 'var(--ink)' : 'var(--ink-3)' }}>
                          {of === 0 ? 'рано' : of < row.total ? `${done} из ${of}` : done}
                          {done > 0 && <span style={{ color: 'var(--ink-3)' }}> · {Math.round((done / of) * 100)}%</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 style={{ margin: '8px 0 0', font: '600 var(--fs-md) var(--font-ui)', color: 'var(--ink)' }}>Работа со своей рукописью</h3>
          <div style={card} role="region" aria-label="Работа со своей рукописью" tabIndex={0}>
            <table style={table}>
              <thead>
                <tr>
                  <th scope="col" style={th}>Канал</th>
                  {WORK_STEPS.map((s) => <th key={s.key} scope="col" style={{ ...th, ...num }}>{s.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {summary.map((row, i) => (
                  <tr key={row.channel}>
                    <th scope="row" style={{ ...td, textAlign: 'left', fontWeight: i === 0 ? 600 : 400 }}>{row.channel}</th>
                    {row.work.map((count, n) => (
                      <td key={WORK_STEPS[n].key} style={{ ...td, ...num, color: count.done > 0 ? 'var(--ink)' : 'var(--ink-3)' }}>{workCell(count)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <details style={note}>
            <summary style={{ cursor: 'pointer' }}>Что считается шагом</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
              {LEAD_STEPS.map((s) => <li key={s.key}>{s.label}: {s.hint}</li>)}
              {WORK_STEPS.map((s) => <li key={s.key}>{s.label}: {s.hint}</li>)}
              <li>«Ждём»: срок возврата ещё не вышел. Знаком ли автор владельцу и напоминали ли ему, отчёт не знает</li>
              <li>Канал «Не определён»: аккаунт создан до учёта или человек не принял куки</li>
            </ul>
          </details>

          <div style={card} role="region" aria-label="Последние регистрации" tabIndex={0}>
            <table style={table}>
              <thead>
                <tr>{LIST_COLUMNS.map((h) => <th key={h} scope="col" style={th}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {leads.slice(0, LIST_LIMIT).map((lead) => {
                  const source = lead.signup_source;
                  const last = [...LEAD_STEPS].reverse().find((s) => lead[s.key]);
                  return (
                    <tr key={lead.id}>
                      <td style={td}><Link to={`/admin/users/${lead.id}`} style={{ color: 'var(--accent)' }}>{displayEmail(lead.email)}</Link></td>
                      <td style={td}>{fmtDate(lead.created_at)}</td>
                      <td style={td}>{leadChannel(source)}</td>
                      <td style={td}>{[source?.campaign, source?.content].filter(Boolean).join(' / ') || '—'}</td>
                      <td style={td}>{source?.landing ?? '—'}</td>
                      <td style={td}>{leadCountry(source?.tz)}</td>
                      <td style={td}>
                        {last?.label ?? 'Регистрация'}
                        {isFirstWeek(lead, now) && <span style={{ color: 'var(--ink-3)' }}> · первая неделя</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {leads.length > LIST_LIMIT && (
            <div style={note}>Показаны последние {LIST_LIMIT} из {leads.length}. В таблице по каналам учтены все.</div>
          )}
        </>
      )}
    </div>
  );
}
