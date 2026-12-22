import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlineEntryStylesheet } from './inline-css.mjs';

const LINK = '<link rel="stylesheet" crossorigin="" href="/assets/index-Ab_1-x.css">';
const page = `<head>${LINK}</head><body></body>`;

test('главный CSS переезжает в <style>, ссылка остаётся и не блокирует отрисовку', () => {
  // «$&» в CSS не должен разворачиваться, как в строке замены.
  const out = inlineEntryStylesheet(page, () => '.a::after{content:"$&"}');
  assert.ok(out.includes('<style data-inlined="/assets/index-Ab_1-x.css">.a::after{content:"$&"}</style>'));
  // Vite ищет link[href][rel=stylesheet] перед загрузкой чанка: без неё он добавил бы CSS заново и ждал его.
  assert.ok(out.includes('<link rel="stylesheet" media="not all" crossorigin="" href="/assets/index-Ab_1-x.css">'));
});

test('повторный проход ничего не меняет', () => {
  const once = inlineEntryStylesheet(page, () => '.a{}');
  assert.equal(inlineEntryStylesheet(once, () => '.a{}'), once);
});

test('страница без главного CSS — ошибка, а не молчаливый пропуск', () => {
  assert.throws(() => inlineEntryStylesheet('<head></head>', () => ''), /главный CSS/);
});
