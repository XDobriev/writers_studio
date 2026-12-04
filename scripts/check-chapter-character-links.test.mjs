import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkChapterCharacterLinks } from './check-chapter-character-links.mjs';

test('production preflight reads only the schema readiness flag', async () => {
  let checked = false;
  await checkChapterCharacterLinks('https://studio.invalid/sb/', 'public-test-key', async (url, init) => {
    checked = true;
    assert.equal(String(url), 'https://studio.invalid/sb/rest/v1/rpc/chapter_character_links_ready');
    assert.equal(init.headers.apikey, 'public-test-key');
    assert.equal(init.method, 'GET');
    return Response.json(true);
  });
  assert.ok(checked);
});

test('production preflight rejects absent or incompatible schemas', async () => {
  for (const response of [
    Response.json({ code: 'PGRST202' }, { status: 404 }),
    Response.json({ code: '42501' }, { status: 403 }),
    Response.json(false),
    new Response('<html>'),
  ]) {
    await assert.rejects(
      checkChapterCharacterLinks('https://studio.invalid', 'public-test-key', async () => response),
      /20261204130000/,
    );
  }
});
