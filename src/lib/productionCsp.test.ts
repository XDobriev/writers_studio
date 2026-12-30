import fs from 'node:fs';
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

// Карты кликов, ссылок и скроллинга Метрики открывают страницу сайта во фрейме. Можно это только
// публичным страницам (sitemap) и /demo: остальное, включая ещё не придуманные маршруты, закрыто.
describe('nginx: кто может показывать сайт в своём фрейме', () => {
  const conf = fs.readFileSync('deploy/nginx.conf', 'utf8').replace(/\r\n/g, '\n');
  const sitemap = fs.readFileSync('scripts/generate-sitemap.mjs', 'utf8');
  const routes = [...fs.readFileSync('src/App.tsx', 'utf8').matchAll(/<Route path="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((path) => path !== '*')
    .map((path) => path.replace(/:\w+/g, 'a1b2-c3'));
  const isPublic = (path: string) => path === '/demo' || sitemap.includes(`loc: '${path}'`);

  const block = conf.match(/map \$request_uri \$as_metrika_frame \{\n([\s\S]*?)\n\}/)?.[1] ?? '';
  const rules = [...block.matchAll(/^\s*"(~\*?)([^"]*)"\s+"([^"]*)";/gm)];
  /** Кому, кроме самого сайта, можно показать адрес во фрейме. */
  const framedBy = (requestUri: string) => {
    const rule = rules.find(([, kind, pattern]) => new RegExp(pattern, kind === '~*' ? 'i' : '').test(requestUri));
    return (rule?.[3] ?? '').split(' ').filter(Boolean);
  };

  it('по умолчанию закрыто, а X-Frame-Options снимается только вместе с разрешением', () => {
    expect(rules).toHaveLength(2);
    expect(block).toMatch(/^\s*default\s+"";$/m);
    expect(conf).toMatch(/map \$as_metrika_frame \$as_x_frame_options \{\n\s*""\s+SAMEORIGIN;\n\s*default\s+"";\n\}/);
    expect(conf).toMatch(/; frame-ancestors 'self'";\n\}/);
    expect(conf).toContain('add_header X-Frame-Options $as_x_frame_options always;');
    expect(conf).toContain('add_header Content-Security-Policy "$as_csp$as_metrika_frame$as_csp_report" always;');
  });

  it.each(routes)('маршрут %s: карты Метрики — только для публичных страниц и /demo', (path) => {
    const sources = framedBy(path);
    if (!isPublic(path)) {
      expect(sources).toEqual([]);
      return;
    }
    expect(sources).toEqual(expect.arrayContaining([
      'https://metrika.yandex.ru', 'https://metrika.yandex.com', 'https://metrica.yandex.com',
      'https://webvisor.com', 'https://*.webvisor.com',
    ]));
    // Только https и только домены Метрики и Вебвизора.
    for (const source of sources) {
      expect(source).toMatch(/^https:\/\/(?:(?:metrika|metrica|metr|analytics)\.(?:yandex(?:\.(?:ru|by|kz|uz|com|com\.tr))?|ya\.ru)|(?:\*\.)?webvisor\.com)$/);
    }
  });

  it.each(['/?utm_source=ig&utm_medium=social', '/avtorskiy-list?utm_source=tg', '/demo?view=map'])(
    'публичный адрес с параметрами %s открывается в картах', (path) => {
      expect(framedBy(path)).toContain('https://metrika.yandex.ru');
    });

  it.each([
    '/Login', '/sb/rest/v1/books', '/sb-health', '/nonexistent',
    // $request_uri не раскодирован: по этим адресам nginx отдаст вход и книги.
    '/%62ooks/a1b2-c3', '//login', '/demo/../login', '/demo/%2e%2e/login', '/./books',
    '/reset-password?token_hash=abc', '/unsubscribe?token=abc', '/confirm-email?token=abc',
    '/?token=secret', '/demo?hash=secret', '/avtorskiy-list?access_token=secret',
  ])('служебный, приватный или токенный адрес %s закрыт', (path) => {
    expect(framedBy(path)).toEqual([]);
  });
});
