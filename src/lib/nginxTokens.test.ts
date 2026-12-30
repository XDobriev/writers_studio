// Токен из адреса — это доступ: к книге (/share, /invite) или к аккаунту (сброс пароля).
// Он не должен оседать в access-логе nginx и уезжать в CSP-отчёты, которые браузер шлёт мимо
// кода приложения. Разбираем сами map из боевого конфига.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const conf = fs.readFileSync('deploy/nginx.conf', 'utf8').replace(/\r\n/g, '\n');

/** Значение nginx-переменной, заданной `map $source $name { … }`, для входного значения. */
function nginxMap(name: string): (input: string) => string {
  const block = conf.match(new RegExp(`map \\$(\\w+) \\$${name} \\{\\n([\\s\\S]*?)\\n\\}`));
  if (!block) throw new Error(`В deploy/nginx.conf нет map $${name}`);
  const [, source, body] = block;
  const rules = [...body.matchAll(/^\s*(?:"(~\*?)([^"]*)"|(default))\s+"([^"]*)";/gm)];
  return (input) => {
    for (const [, kind, pattern, isDefault, value] of rules) {
      if (isDefault) continue;
      const found = input.match(new RegExp(pattern, kind === '~*' ? 'i' : ''));
      if (found) return value.replace(/\$\{?(\w+)\}?/g, (_, group) => found.groups?.[group] ?? '');
    }
    const fallback = rules.find((rule) => rule[3])?.[4] ?? '';
    return fallback === `$${source}` ? input : fallback;
  };
}

const SECRET = 'a1b2c3d4e5';
const WITH_TOKEN = [
  `/share/${SECRET}`,
  `/SHARE/${SECRET}?utm=1`,
  `/invite/${SECRET}/`,
  `/reset-password?token_hash=${SECRET}&type=recovery`,
  `/unsubscribe?token=${SECRET}`,
  `/confirm-email?token=${SECRET}`,
  // Возврат из Telegram: по этим данным с подписью можно войти в аккаунт ещё 15 минут.
  `/login?tg_state=s&id=1&auth_date=2&hash=${SECRET}`,
  `/sb/auth/v1/verify?type=recovery&token=${SECRET}`,
];
const PLAIN = ['/', '/books/1/editor', '/assets/index-Ab12.js', '/sb/rest/v1/books?select=id&order=position'];

describe('nginx: токены в адресах', () => {
  it.each(WITH_TOKEN)('в лог не попадает токен из %s', (path) => {
    expect(nginxMap('as_log_uri')(path)).not.toContain(SECRET);
    expect(nginxMap('as_log_uri')(path)).toContain('[token]');
    expect(nginxMap('as_log_referer')(`https://avtorstudio.com${path}`)).not.toContain(SECRET);
  });

  it.each(PLAIN)('остальные адреса пишутся как есть: %s', (path) => {
    expect(nginxMap('as_log_uri')(path)).toBe(path);
    expect(nginxMap('as_log_referer')(`https://avtorstudio.com${path}`)).toBe(`https://avtorstudio.com${path}`);
  });

  it('error-лог входа не пишет строку запроса: в ней токен целиком', () => {
    const auth = conf.match(/^ {4}location \^~ \/(?:sb\/)?auth\/ \{\n[\s\S]*?\n {4}\}/gm) ?? [];
    expect(auth).toHaveLength(2);
    for (const location of auth) expect(location).toMatch(/^ {8}error_log \/var\/log\/nginx\/error\.log crit;$/m);
  });

  it('все серверы пишут лог в этом формате', () => {
    const servers = conf.match(/^server \{$/gm) ?? [];
    expect(conf.match(/^ {4}access_log \/var\/log\/nginx\/access\.log as_redacted;$/gm)).toHaveLength(servers.length);
    const format = conf.match(/log_format as_redacted ([\s\S]*?);\n/)?.[1] ?? '';
    expect(format).toContain('$as_log_uri');
    expect(format).toContain('$as_log_referer');
    expect(format).not.toMatch(/\$request\b|\$request_uri|\$http_referer|\$args\b/);
  });

  it('на страницах с токеном браузер не шлёт CSP-отчёты и не передаёт адрес дальше', () => {
    const report = nginxMap('as_csp_report');
    const policy = nginxMap('as_referrer_policy');
    for (const path of WITH_TOKEN) {
      expect(report(path), path).toBe('');
      expect(policy(path), path).toBe('origin');
    }
    for (const path of PLAIN) {
      expect(report(path), path).toMatch(/^; report-uri https:\/\/\S+sentry\.io\//);
      expect(policy(path), path).toBe('strict-origin-when-cross-origin');
    }
    expect(conf).toContain('add_header Content-Security-Policy "$as_csp$as_csp_frame_ancestors$as_csp_report" always;');
    expect(conf).toContain('add_header Referrer-Policy $as_referrer_policy always;');
  });
});
