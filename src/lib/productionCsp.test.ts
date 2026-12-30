import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { productionCsp } from '../../e2e/productionCsp';

const policies = productionCsp();
const directive = (csp: string, name: string) =>
  csp.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `)) ?? '';

const nginxConf = fs.readFileSync('deploy/nginx.conf', 'utf8').replace(/\r\n/g, '\n');
const app = fs.readFileSync('src/App.tsx', 'utf8');
const sitemap = fs.readFileSync('scripts/generate-sitemap.mjs', 'utf8');
const inSitemap = (path: string) => sitemap.includes(`loc: '${path}'`);
const appRoutes = [...app.matchAll(/<Route path="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((path) => path !== '*')
  .map((path) => path.replace(/:\w+/g, 'a1b2-c3'));

function nginxMap(name: string): (input: string) => string {
  const block = nginxConf.match(new RegExp(`map \\$\\w+ \\$${name} \\{\\n([\\s\\S]*?)\\n\\}`));
  if (!block) throw new Error(`В deploy/nginx.conf нет map $${name}`);
  const rules = [...block[1].matchAll(/^\s*(?:"(~\*?)([^"]*)"|(default))\s+"([^"]*)";/gm)];
  return (input) => {
    for (const [, kind, pattern, isDefault, value] of rules) {
      if (isDefault) continue;
      if (new RegExp(pattern, kind === '~*' ? 'i' : '').test(input)) return value;
    }
    return rules.find((rule) => rule[3])?.[4] ?? '';
  };
}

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

// Карты кликов, ссылок и скроллинга Яндекс.Метрики открывают публичные страницы во фрейме.
// Приватные разделы приложения (всё вне sitemap и /demo) и адреса с токенами не должны
// встраиваться никуда, кроме 'self'. Сверка с App.tsx не даст забыть новый приватный маршрут.
describe('nginx: карты Яндекс.Метрики (frame-ancestors и X-Frame-Options)', () => {
  const frameAncestors = nginxMap('as_csp_frame_ancestors');
  const xFrameOptions = nginxMap('as_x_frame_options');
  const isFramableInMetrika = (path: string) =>
    inSitemap(path) || path === '/demo' || path.startsWith('/demo/');

  it('в заголовках server используются map-переменные фреймов', () => {
    expect(nginxConf).toContain('add_header X-Frame-Options $as_x_frame_options always;');
    expect(nginxConf).toContain('add_header Content-Security-Policy "$as_csp$as_csp_frame_ancestors$as_csp_report" always;');
  });

  it.each(appRoutes)('маршрут %s: встраивание в карты Метрики только для публичных страниц и /demo', (path) => {
    if (isFramableInMetrika(path)) {
      expect(frameAncestors(path)).toContain("frame-ancestors 'self'");
      expect(frameAncestors(path)).toContain('https://metrika.yandex.ru');
      expect(frameAncestors(path)).toContain('https://webvisor.com');
      expect(frameAncestors(path)).toContain('https://*.webvisor.com');
      expect(xFrameOptions(path)).toBe('');
    } else {
      expect(frameAncestors(path)).toBe("; frame-ancestors 'self'");
      expect(xFrameOptions(path)).toBe('SAMEORIGIN');
    }
  });

  it.each([
    '/?utm_source=ig&utm_medium=social',
    '/avtorskiy-list?utm_source=tg',
    '/demo?utm_source=ig',
  ])('публичный адрес с UTM %s открывается в картах Метрики', (path) => {
    expect(frameAncestors(path)).toContain('https://metrika.yandex.ru');
    expect(xFrameOptions(path)).toBe('');
  });

  it.each([
    '/Login',
    '/sb/rest/v1/books',
    '/reset-password?token_hash=abc',
    '/unsubscribe?token=abc',
    '/confirm-email?token=abc',
    '/?token=secret',
    '/demo?hash=secret',
    '/avtorskiy-list?access_token=secret',
  ])('служебный, приватный или токенный адрес %s закрыт от встраивания', (path) => {
    expect(frameAncestors(path)).toBe("; frame-ancestors 'self'");
    expect(xFrameOptions(path)).toBe('SAMEORIGIN');
  });
});
