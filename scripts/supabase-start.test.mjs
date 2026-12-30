import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startStand } from './supabase-start.mjs';

const LIMIT = 'failed to pull docker image: Error response from daemon: error from registry: Data limit exceeded';

// Стенд, который отвечает по списку; записывает, из какого реестра его запускали.
function fakeStand(results) {
  const calls = [];
  const deps = {
    start: (registry) => {
      calls.push(registry ?? 'основной');
      return results.shift() ?? assert.fail('лишний запуск');
    },
    stop: () => calls.push('стоп'),
    wait: () => calls.push('пауза'),
    log: () => {},
  };
  return { calls, deps };
}
const ok = { ok: true, out: '' };
const failed = (out) => ({ ok: false, out });

test('стенд поднялся сразу: один запуск', () => {
  const { calls, deps } = fakeStand([ok]);
  assert.equal(startStand(deps).ok, true);
  assert.deepEqual(calls, ['основной']);
});

test('реестр не отдал образы: берём их из запасного', () => {
  const { calls, deps } = fakeStand([failed(LIMIT), ok]);
  assert.equal(startStand(deps).ok, true);
  assert.deepEqual(calls, ['основной', 'стоп', 'ghcr.io']);
});

test('образ оборвался на середине: это тоже сбой скачивания', () => {
  const { calls, deps } = fakeStand([failed('failed to display json stream: unexpected EOF'), ok]);
  assert.equal(startStand(deps).ok, true);
  assert.deepEqual(calls, ['основной', 'стоп', 'ghcr.io']);
});

test('не отдали оба реестра: пауза и ещё один круг, потом честный провал', () => {
  const { calls, deps } = fakeStand([failed(LIMIT), failed(LIMIT), failed(LIMIT), failed(LIMIT)]);
  const result = startStand(deps);
  assert.equal(result.ok, false);
  assert.match(result.out, /Data limit exceeded/);
  assert.deepEqual(calls, ['основной', 'стоп', 'ghcr.io', 'стоп', 'пауза', 'основной', 'стоп', 'ghcr.io']);
});

test('ошибка в миграции роняет проверку сразу, без повторов', () => {
  const { calls, deps } = fakeStand([failed('ERROR: relation "books" does not exist (SQLSTATE 42P01)')]);
  const result = startStand(deps);
  assert.equal(result.ok, false);
  assert.match(result.out, /42P01/);
  assert.deepEqual(calls, ['основной']);
});

test('ошибка в миграции после запасного реестра тоже роняет проверку', () => {
  const { calls, deps } = fakeStand([failed(LIMIT), failed('ERROR: syntax error (SQLSTATE 42601)')]);
  assert.equal(startStand(deps).ok, false);
  assert.deepEqual(calls, ['основной', 'стоп', 'ghcr.io']);
});

test('контейнер не успел стать healthy: второй запуск из того же реестра', () => {
  const { calls, deps } = fakeStand([failed(LIMIT), failed('storage container is unhealthy'), ok]);
  assert.equal(startStand(deps).ok, true);
  assert.deepEqual(calls, ['основной', 'стоп', 'ghcr.io', 'ghcr.io']);
});
