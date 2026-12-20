// Снимки героя лендинга кэшируются на год (immutable), поэтому адрес обязан меняться вместе с картинкой.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HERO_CAPTURE } from '../data/heroCapture';

const nginx = readFileSync('deploy/nginx.conf', 'utf8');

/** Cache-Control по $request_uri так, как его выбирает nginx: первое совпавшее правило map. */
function cacheControl(uri: string): string {
  const block = /map \$request_uri \$as_cache_control \{([\s\S]*?)\n\}/.exec(nginx)![1];
  for (const [, flag, pattern, value] of block.matchAll(/^\s*~(\*?)(\S+)\s+"([^"]*)";/gm)) {
    if (new RegExp(pattern, flag ? 'i' : '').test(uri)) return value;
  }
  return /default\s+"([^"]*)";/.exec(block)![1];
}

describe('кэш снимков героя лендинга (T-37)', () => {
  it.each(Object.values(HERO_CAPTURE))('$src: версия в адресе — хеш самой картинки', ({ src }) => {
    const [path, version] = src.split('?v=');
    expect(version).toBe(createHash('sha1').update(readFileSync(`public${path}`)).digest('hex').slice(0, 8));
  });

  // Иначе отсутствующий снимок отдаётся как index.html и на год ложится в кэш под видом картинки.
  it('отсутствующий снимок — 404, а не index.html', () => {
    expect(nginx).toMatch(/location \^~ \/hero\/ \{\s*try_files \$uri =404;/);
  });

  // index.html с новым ?v= не должен появиться раньше самой картинки: старая закэшировалась бы на год.
  it('деплой заливает снимки раньше index.html', () => {
    const workflow = readFileSync('.github/workflows/deploy-timeweb.yml', 'utf8');
    const hero = workflow.indexOf(' dist/hero/ ');
    expect(hero).toBeGreaterThan(-1);
    expect(hero).toBeLessThan(workflow.indexOf(" --exclude '/assets/' "));
  });

  it('адрес с версией кэшируется на год, без версии — на сутки', () => {
    expect(cacheControl(HERO_CAPTURE.desktop.src)).toBe('public, max-age=31536000, immutable');
    expect(cacheControl('/hero/editor-desktop.webp')).toBe('public, max-age=86400');
    expect(cacheControl('/favicon.svg?v=1a2b')).toBe('public, max-age=86400');
  });
});
