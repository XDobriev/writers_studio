// Полные романы через импорт, поиск, Word, архив и поиск героев (T-49).
// Запуск: npm run check:novels [-- ключ …]; ключи и издания — scripts/novels/editions.mjs.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EDITIONS, fetchEdition } from './novels/editions.mjs';

const PARALLEL = 5;
/** Глав в одной проверке Word: роман целиком шёл бы несколько минут. */
const WORD_CHAPTERS = 60;
const PARTS = ['импорт', 'Word', 'архив', 'герои'];

const asked = process.argv.slice(2);
const unknown = asked.filter((k) => !EDITIONS[k]);
if (unknown.length) { console.error(`Нет такого издания: ${unknown.join(', ')}. Есть: ${Object.keys(EDITIONS).join(', ')}`); process.exit(1); }
const keys = asked.length ? asked : Object.keys(EDITIONS);

const files = Object.fromEntries(await Promise.all(keys.map(async (key) => {
  const { file, sha256, changed } = await fetchEdition(key);
  if (changed) throw new Error(`${EDITIONS[key].title}: текст издания изменился (sha256 ${sha256}). Проверьте источник и обновите editions.mjs.`);
  return [key, file];
})));

const dir = mkdtempSync(join(tmpdir(), 'novels-report-'));
const report = join(dir, 'report.ndjson');
writeFileSync(report, '');

const run = ({ key, part, slice }) => new Promise((done) => {
  const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--config', 'scripts/novels/vitest.config.ts', '-t', ` ${part}`], {
    env: { ...process.env, NOVEL: key, NOVEL_FILE: files[key], NOVEL_REPORT: report, ...(slice && { NOVEL_SLICE: slice }), NO_COLOR: '1' },
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.on('close', (code) => {
    const ok = code === 0 && /1 passed/.test(log);
    console.log(`${ok ? '✓' : '✗'} ${EDITIONS[key].title}: ${part}${slice ? `, главы ${slice}` : ''}`);
    if (!ok) console.log(log.split('\n').slice(0, 60).join('\n').slice(0, 5000));
    done(ok);
  });
});

// Сначала самые долгие: короткие заполняют хвост.
const size = Object.fromEntries(keys.map((k) => [k, readFileSync(files[k]).length]));
const jobs = keys.flatMap((key) => PARTS.flatMap((part) => (part === 'Word'
  ? Array.from({ length: Math.ceil(EDITIONS[key].chapters / WORD_CHAPTERS) }, (_, i) => ({ key, part, slice: `${i * WORD_CHAPTERS}-${(i + 1) * WORD_CHAPTERS}` }))
  : { key, part })))
  .sort((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part) || size[b.key] - size[a.key]);
const results = [];
await Promise.all(Array.from({ length: PARALLEL }, async () => { while (jobs.length) results.push(await run(jobs.shift())); }));

const lines = readFileSync(report, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
for (const key of keys) {
  console.log(`\n${EDITIONS[key].title} (${EDITIONS[key].language})`);
  const time = Object.assign({}, ...lines.filter((l) => l.key === key && l.name === 'время').map((l) => l.value));
  console.log(`  время, мс: ${Object.entries(time).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const l of lines) if (l.key === key && l.name !== 'время') console.log(`  ${l.name}: ${Array.isArray(l.value) ? l.value.join(', ') : l.value}`);
}
rmSync(dir, { recursive: true, force: true });
process.exit(results.every(Boolean) ? 0 : 1);
