import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlinePhoneHero } from './inline-hero.mjs';

const DESKTOP = '<img class="lnd-hero-shot" src="/hero/editor-desktop.webp?v=79427fe9">';
const page = `<picture><source media="(max-width: 639px)" srcset="/hero/editor-phone.webp?v=eb187495" width="390">${DESKTOP}</picture>`;

test('телефонный снимок переезжает в саму страницу, компьютерный остаётся по адресу', () => {
  const asked = [];
  const out = inlinePhoneHero(page, (path) => { asked.push(path); return Buffer.from('webp'); });
  assert.deepEqual(asked, ['/hero/editor-phone.webp']);
  assert.ok(out.includes(`<source media="(max-width: 639px)" srcset="data:image/webp;base64,${Buffer.from('webp').toString('base64')}" width="390">`));
  assert.ok(out.includes(DESKTOP));
});

test('повторный проход ничего не меняет', () => {
  const once = inlinePhoneHero(page, () => Buffer.from('webp'));
  assert.equal(inlinePhoneHero(once, () => Buffer.from('other')), once);
});

test('страница без телефонного кадра — ошибка, а не молчаливый пропуск', () => {
  assert.throws(() => inlinePhoneHero('<body></body>', () => Buffer.from('')), /телефонный снимок/);
});
