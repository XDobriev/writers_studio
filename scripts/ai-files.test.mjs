import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');

test('манифест для ИИ-агентов ссылается только на опубликованные файлы', () => {
  const { entries } = JSON.parse(read('.well-known/ard.json'));
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    for (const field of ['identifier', 'displayName', 'type', 'url']) assert.ok(entry[field], `${entry.identifier}: ${field}`);
    const file = entry.url.replace('https://avtorstudio.com/', '');
    assert.ok(existsSync(new URL(`../public/${file}`, import.meta.url)), entry.url);
  }
});

test('robots.txt не закрывает сайт от обучающих роботов и закрывает личные разделы', () => {
  const robots = read('robots.txt');
  assert.ok(!robots.includes('CCBot'));
  for (const path of ['/books', '/admin', '/share/', '/invite/']) assert.ok(robots.includes(`Disallow: ${path}`), path);
});
