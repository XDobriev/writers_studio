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
  ]) {
    let requests = 0;
    await assert.rejects(
      checkChapterCharacterLinks('https://studio.invalid', 'public-test-key', async () => { requests++; return response; }, 0),
      /20261204211627/,
    );
    assert.equal(requests, 1); // база ответила «нет»: повторять незачем
  }
});

const silent = [
  async () => { throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }); },
  async () => new Response('Bad Gateway', { status: 502 }),
  async () => new Response('<html>'),
];

test('production preflight survives a brief network failure', async () => {
  for (const fail of silent) {
    let requests = 0;
    await checkChapterCharacterLinks('https://studio.invalid', 'public-test-key',
      async () => (++requests < 3 ? fail() : Response.json(true)), 0);
    assert.equal(requests, 3);
  }
});

test('production preflight stays closed when the database keeps silent and does not blame the migration', async () => {
  for (const fail of silent) {
    let requests = 0;
    await assert.rejects(
      checkChapterCharacterLinks('https://studio.invalid', 'public-test-key', async () => { requests++; return fail(); }, 0),
      (error) => /не ответил за 3 попытки/.test(error.message) && !/20261204211627/.test(error.message),
    );
    assert.equal(requests, 3);
  }
});
