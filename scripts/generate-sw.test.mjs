import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSwSource, collectPrecacheUrls, computeBuildRevision } from './generate-sw.mjs';

test('collectPrecacheUrls собирает shell и ассеты без source maps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'as-sw-test-'));
  try {
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    writeFileSync(join(dir, 'manifest.json'), '{}');
    writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'app-abc.js'), 'console.log(1)');
    writeFileSync(join(dir, 'assets', 'app-abc.js.map'), '{}');
    writeFileSync(join(dir, 'assets', 'Admin-xyz.js'), 'admin');
    writeFileSync(join(dir, 'assets', 'style-123.css'), 'body{}');
    writeFileSync(join(dir, 'assets', 'font-1.woff2'), 'font');
    writeFileSync(join(dir, 'assets', 'font-1.woff'), 'legacy-font');

    const urls = collectPrecacheUrls(dir);
    assert.deepEqual(urls, [
      '/',
      '/manifest.json',
      '/favicon.svg',
      '/assets/app-abc.js',
      '/assets/font-1.woff2',
      '/assets/style-123.css',
    ]);

    const rev1 = computeBuildRevision(dir, urls);
    writeFileSync(join(dir, 'index.html'), '<html><body>v2</body></html>');
    const rev2 = computeBuildRevision(dir, urls);
    assert.notEqual(rev1, rev2);

    const sw = buildSwSource(rev1, urls);
    assert.match(sw, new RegExp(`as-shell-${rev1}`));
    assert.match(sw, /pathname\.startsWith\('\/sb\/'\)/);
    assert.match(sw, /SKIP_WAITING/);
    assert.doesNotMatch(sw, /cache\.put\('\/'/);
    // Синтаксическая валидность сгенерированного SW
    assert.doesNotThrow(() => new Function(sw));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
