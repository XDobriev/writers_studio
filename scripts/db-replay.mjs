#!/usr/bin/env node
// Проверка, что схема воспроизводится из миграций с нуля (T-20):
// временный проект Supabase → все supabase/migrations/*.sql → supabase/tests/*.sql → остановка.
// Нужны Docker и Supabase CLI (npx supabase). Прод не трогает.
// Порты 643xx, чтобы не мешать другим локальным стендам (543xx).
//
//   npm run db:replay            — проверить и остановить стенд
//   npm run db:replay -- --keep  — оставить стенд запущенным (БД: postgresql://postgres:postgres@127.0.0.1:64322/postgres)

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startStand } from './supabase-start.mjs';

const root = resolve(import.meta.dirname, '..');
const keep = process.argv.includes('--keep');
const work = join(tmpdir(), 'avtorstudio-db-replay');
const projectId = 'avtorstudio-replay';
const dbContainer = `supabase_db_${projectId}`;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function run(cmd, args, opts = {}) {
  // input: '' — CLI не должен ждать ответа на вопросы.
  const r = spawnSync(cmd, args, { encoding: 'utf8', input: '', shell: process.platform === 'win32', ...opts });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function supabase(...args) {
  // Версия закреплена: CI гоняет то же, что локально, и не берёт новую CLI без проверки.
  return run(npx, ['--yes', 'supabase@2.106.0', ...args, '--workdir', work]);
}

function fail(msg, out = '') {
  console.error(`✗ ${msg}`);
  if (out) console.error(out.split('\n').filter((l) => !l.includes('NOTICE')).slice(-15).join('\n'));
  if (!keep) supabase('stop', '--no-backup');
  process.exit(1);
}

if (!run('docker', ['info']).ok) fail('Docker не запущен');

rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'supabase'), { recursive: true });
// Минимальный конфиг вместо `supabase init`: остальное CLI берёт по умолчанию.
writeFileSync(join(work, 'supabase', 'config.toml'), [
  `project_id = "${projectId}"`,
  '[api]', 'port = 64321',
  '[db]', 'port = 64322', 'shadow_port = 64320', 'major_version = 17',
  '[db.pooler]', 'enabled = false', 'port = 64329',
  '[db.seed]', 'enabled = false',
  '[studio]', 'enabled = false',
  '[inbucket]', 'enabled = false',
  '[analytics]', 'enabled = false',
  '[realtime]', 'enabled = false',
  '[edge_runtime]', 'enabled = false',
  '',
].join('\n'));
// Поштучно: fs.cpSync на Windows падает нативно, если в пути есть кириллица.
const migrations = readdirSync(join(root, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'));
mkdirSync(join(work, 'supabase', 'migrations'));
for (const f of migrations) copyFileSync(join(root, 'supabase', 'migrations', f), join(work, 'supabase', 'migrations', f));
// CLI пропускает такие файлы с предупреждением, и проверка прошла бы без них.
const misnamed = migrations.filter((f) => !/^\d+_.*\.sql$/.test(f));
if (misnamed.length) fail(`неверное имя миграции: ${misnamed.join(', ')}`);
const versions = migrations.map((f) => f.split('_')[0]);
const dup = versions.filter((v, i) => versions.indexOf(v) !== i);
if (dup.length) fail(`повторяются номера миграций: ${[...new Set(dup)].join(', ')}`);

supabase('stop', '--no-backup');
const excluded = 'studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,realtime';
const start = startStand({
  start: (registry) => {
    if (registry) process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY = registry;
    else delete process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY;
    return supabase('start', '-x', excluded);
  },
  stop: () => supabase('stop', '--no-backup'),
  wait: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000),
});
if (!start.ok) fail('миграции не применились с нуля', start.out);
console.log(`✓ применено миграций: ${migrations.length}`);

const testsDir = join(root, 'supabase', 'tests');
const tests = existsSync(testsDir) ? readdirSync(testsDir).filter((f) => f.endsWith('.sql')).sort() : [];
if (!tests.length) fail('нет SQL-тестов в supabase/tests');
let failed = 0;
for (const t of tests) {
  // supabase_admin — как в облаке: тестам нужен SET ROLE supabase_auth_admin.
  const r = spawnSync('docker', ['exec', '-i', dbContainer, 'psql', '-U', 'supabase_admin', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-q'], { input: readFileSync(join(testsDir, t)), encoding: 'utf8' });
  if (r.status === 0) {
    console.log(`✓ ${t}`);
  } else {
    failed++;
    // Весь stderr: сбой docker exec и вторые строки сообщений не содержат «ERROR».
    console.error(`✗ ${t}\n${r.error?.message ?? ''}${(r.stderr ?? '').split('\n').filter((l) => !l.includes('NOTICE')).join('\n')}`);
  }
}

if (!keep) supabase('stop', '--no-backup');
if (failed) process.exit(1);
console.log(keep ? '✓ стенд оставлен запущенным (--keep)' : '✓ готово, стенд остановлен');
