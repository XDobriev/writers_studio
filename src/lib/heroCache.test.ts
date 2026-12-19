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

  it('адрес с версией кэшируется на год, без версии — на сутки', () => {
    expect(cacheControl(HERO_CAPTURE.desktop.src)).toBe('public, max-age=31536000, immutable');
    expect(cacheControl('/hero/editor-desktop.webp')).toBe('public, max-age=86400');
    expect(cacheControl('/favicon.svg?v=1a2b')).toBe('public, max-age=86400');
  });
});
