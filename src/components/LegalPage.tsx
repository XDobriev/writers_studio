import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LogoMark } from './LogoMark';

// Общий каркас юридических документов: /privacy и /consent.
export function LegalPage({ title, revision, children }: { title: string; revision: string; children: ReactNode }) {
  return (
    <div className="as doc-page" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px' }}>
      <div style={{ maxWidth: 680, margin: '0 auto', overflowWrap: 'break-word' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 48 }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
            <LogoMark size={20} />
            <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
          </Link>
        </div>

        <h1 style={{ font: '600 var(--fs-display)/1.1 var(--font-serif)', letterSpacing: '-0.02em', marginBottom: 8 }}>
          {title}
        </h1>
        <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 24 }}>
          {revision}
        </p>

        {children}

        <div style={{ marginTop: 48, paddingTop: 24, borderTop: '1px solid var(--border-soft)' }}>
          <Link
            to="/"
            className="tap-area"
            style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'none' }}
          >
            ← На главную
          </Link>
        </div>
      </div>
    </div>
  );
}

export function LegalNote({ children }: { children: ReactNode }) {
  return (
    <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 48, padding: '14px 16px', background: 'var(--surface)', borderRadius: 'var(--r-10)' }}>
      {children}
    </p>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 32 }}>
      <h2 style={{ font: '500 var(--fs-lg) var(--font-ui)', color: 'var(--ink)', marginBottom: 10 }}>{title}</h2>
      <div className="legal-body" style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)' }}>
        {children}
      </div>
    </section>
  );
}
