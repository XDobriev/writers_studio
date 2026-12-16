import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lastCommitDate, routes } from './generate-sitemap.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('lastCommitDate берёт самый свежий из файлов страницы и молчит при обрезанной истории', () => {
  const dir = mkdtempSync(join(tmpdir(), 'as-sitemap-test-'));
  const full = join(dir, 'full');
  const shallow = join(dir, 'shallow');
  // Переменные git из хука (GIT_DIR и пр.) увели бы команды в репозиторий проекта.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (cwd, args, extra = {}) => execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...env, ...extra } });
  const commit = (file, date) => {
    writeFileSync(join(full, file), date);
    git(full, ['add', file]);
    git(full, ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', file], {
      GIT_AUTHOR_DATE: `${date}T12:00:00`, GIT_COMMITTER_DATE: `${date}T12:00:00`,
    });
  };
  try {
    git(dir, ['init', 'full']);
    commit('page', '2026-01-10');
    commit('section', '2026-03-20');
    commit('other', '2026-05-30');

    assert.equal(lastCommitDate(['page'], full), '2026-01-10');
    assert.equal(lastCommitDate(['page', 'section'], full), '2026-03-20');
    assert.equal(lastCommitDate(['missing'], full), null);

    git(dir, ['clone', '--depth', '1', pathToFileURL(full).href, 'shallow']);
    assert.equal(lastCommitDate(['page'], shallow), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('все файлы страниц существуют, а секции лендинга перечислены в sources главной', () => {
  for (const { sources } of routes) {
    for (const source of sources) assert.ok(existsSync(join(root, source)), source);
  }
  const home = routes.find((r) => r.loc === '/').sources;
  const landing = readFileSync(join(root, 'src/pages/Landing.tsx'), 'utf8');
  const sections = [...landing.matchAll(/from '\.\.\/components\/(Landing\w+)'/g)].map((m) => `src/components/${m[1]}.tsx`);
  assert.ok(sections.length > 0);
  for (const section of sections) assert.ok(home.includes(section), section);
});
