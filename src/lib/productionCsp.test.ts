import { describe, expect, it } from 'vitest';
import { productionCsp } from '../../e2e/productionCsp';

const policies = productionCsp();
const directive = (csp: string, name: string) =>
  csp.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `)) ?? '';

describe('боевой CSP', () => {
  it('читается из обоих конфигов', () => {
    expect(policies.map(([host]) => host)).toEqual(['nginx', 'vercel']);
  });

  it.each(policies)('%s: в e2e не отправляет отчёты в боевой Sentry', (_host, csp) => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toMatch(/report-(uri|to)/);
  });

  it.each(policies)('%s: формы отправляются только на свой адрес', (_host, csp) => {
    expect(directive(csp, 'form-action')).toBe("form-action 'self'");
  });

  // t.me отдаёт аватар редиректом на CDN, а CSP проверяет и конечный адрес.
  it.each(policies)('%s: пускает аватары Telegram после редиректа', (_host, csp) => {
    const images = directive(csp, 'img-src').split(' ');
    expect(images).toEqual(expect.arrayContaining([
      'https://t.me', 'https://*.telesco.pe', 'https://*.cdn-telegram.org',
    ]));
  });
});
