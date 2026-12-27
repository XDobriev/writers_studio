// Адрес, которого нет в приложении, nginx отдаёт с кодом 404: иначе Яндекс копит «дубли» главной
// (так в индексации появились /one-time-pro и /recurring-check). Обратная сторона: новый маршрут, забытый
// в map $as_app_route, ответит 404 в проде. Поэтому список сверяется с App.tsx.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const conf = fs.readFileSync('deploy/nginx.conf', 'utf8').replace(/\r\n/g, '\n');
const app = fs.readFileSync('src/App.tsx', 'utf8');

const block = conf.match(/map \$uri \$as_app_route \{\n([\s\S]*?)\n\}/)?.[1] ?? '';
const patterns = [...block.matchAll(/^\s*"~(\*?)([^"]+)"\s+1;/gm)].map((m) => new RegExp(m[2], m[1] ? 'i' : ''));
const isKnown = (uri: string) => new RegExp(`^\\s*"${uri}"\\s+1;`, 'm').test(block) || patterns.some((re) => re.test(uri));

const routes = [...app.matchAll(/<Route path="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((path) => path !== '*')
  .map((path) => path.replace(/:\w+/g, 'a1b2-c3'));

describe('nginx: 404 для несуществующих адресов', () => {
  it('маршруты из App.tsx разобраны', () => {
    expect(routes).toContain('/');
    expect(routes).toContain('/books/a1b2-c3/editor');
    expect(routes.length).toBeGreaterThan(25);
  });

  it.each(routes)('приложение открывается по адресу %s', (path) => {
    expect(isKnown(path)).toBe(true);
  });

  // React Router не различает регистр, и письма или мессенджеры могут его поменять.
  it('регистр в адресе не важен', () => {
    expect(isKnown('/Login')).toBe(true);
  });

  it.each(['/one-time-pro', '/recurring-check', '/pricing', '/blog/abc', '/loginx', '/demo-old', '/x/login'])(
    'несуществующий адрес получает 404: %s',
    (path) => { expect(isKnown(path)).toBe(false); },
  );

  it('неизвестный адрес отвечает 404, но показывает страницу приложения', () => {
    const spa = conf.match(/location @spa \{\n([\s\S]*?)\n {4}\}/)?.[1] ?? '';
    expect(spa).toContain('error_page 404 @not_found;');
    expect(spa).toMatch(/if \(\$as_app_route = 0\) \{\s*return 404;\s*\}/);
    expect(conf).toMatch(/location @not_found \{\n\s*rewrite \^ \/index\.html break;\n\s*\}/);
  });
});

describe('nginx: короткие ссылки из профилей', () => {
  const links = [...conf.matchAll(/location ~\* (\S+) \{\s*return 302 ([^;]+);\s*\}/g)]
    .map(([, pattern, target]) => ({ path: new RegExp(pattern, 'i'), target }));
  const redirect = (path: string) => links.find(link => link.path.test(path))?.target;

  it.each([
    ['at', 'authortoday'], ['ig', 'instagram'], ['vk', 'vk'], ['tg', 'telegram'],
  ])('/%s ведёт на главную с метками профиля %s', (code, source) => {
    const target = `https://avtorstudio.com/?utm_source=${source}&utm_medium=social&utm_campaign=profile`;
    expect(redirect(`/${code}`)).toBe(target);
    expect(redirect(`/${code.toUpperCase()}/`)).toBe(target);
    expect(redirect(`/${code}/other`)).toBeUndefined();
    expect(redirect(`/${code}x`)).toBeUndefined();
  });
});

// Яндекс находит служебные страницы сам, по счётчику Метрики: 25.12.2026 так в базу попала /profile,
// потому что её забыли в map $as_robots_tag. Поэтому страница либо в sitemap, либо закрыта noindex.
describe('nginx: в поиск попадают только страницы из sitemap', () => {
  const sitemap = fs.readFileSync('scripts/generate-sitemap.mjs', 'utf8');
  const inSitemap = (path: string) => sitemap.includes(`loc: '${path}'`);
  const robots = conf.match(/map \$request_uri \$as_robots_tag \{\n([\s\S]*?)\n\}/)?.[1] ?? '';
  const hidden = [...robots.matchAll(/^\s*~(\*?)(\S+)\s+"noindex, nofollow";/gm)].map((m) => new RegExp(m[2], m[1] ? 'i' : ''));

  it.each(routes)('%s: либо в sitemap, либо noindex', (path) => {
    expect(hidden.some((re) => re.test(path))).toBe(!inSitemap(path));
  });

  // /Login открывается так же, как /login, значит и закрыт должен быть так же.
  it('регистр в адресе не важен', () => {
    expect(hidden.some((re) => re.test('/Login'))).toBe(true);
  });
});
