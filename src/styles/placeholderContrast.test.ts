import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Без своего правила подсказку красит браузер: #757575 на полях студии — контраст 3.0–4.0 при норме 4.5.
describe('подсказки в пустых полях', () => {
  const css = readFileSync('src/styles/design-system.css', 'utf8');

  it('по умолчанию берут цвет темы, и класс поля может его сменить', () => {
    expect(css).toMatch(/:where\(input, textarea\)::placeholder \{ color: var\(--ink-3\); opacity: 1; \}/);
  });

  it('на листе рукописи — цвет бумаги: лист светлый и в тёмной теме', () => {
    expect(css).toMatch(/\.sheet-title::placeholder \{ color: var\(--paper-ink-2\); opacity: 0\.8; \}/);
    expect(css).toMatch(/\.is-editor-empty:first-child::before \{[^}]*color: var\(--paper-ink-2\);\s*opacity: 0\.8;/);
  });
});
