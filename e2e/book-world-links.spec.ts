import type { SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';
import { test, expect, loginAndGetBookHref } from './fixtures';
import { createChapterWithText, serverClient } from './chapters';

/**
 * Связи персонажей и места карты рядом с текстом (feat/book-world-links).
 * Данные создаются под e2e-аккаунтом в его книге и удаляются после теста: главы, места и герои
 * чистит fixtures.ts, связи и дороги — afterEach ниже.
 */
const BOOK = process.env.E2E_BOOK_ID ?? 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SHOTS = process.env.E2E_SHOTS ?? '';

let sb: SupabaseClient;
let relationshipIds: string[] = [];
let connectionIds: string[] = [];

test.afterEach(async () => {
  if (!sb) return;
  if (connectionIds.length) await sb.from('location_connections').delete().in('id', connectionIds);
  if (relationshipIds.length) await sb.from('character_relationships').delete().in('id', relationshipIds);
  relationshipIds = [];
  connectionIds = [];
});

/** Вопрос об орфографии стоит над листом и не отнимает у него ширину (в новом контексте на него ещё не ответили). */
async function expectOfferAboveSheet(page: Page) {
  const offer = page.locator('.spell-offer').first();
  await expect(offer).toBeVisible({ timeout: 15_000 });
  const offerBox = (await offer.boundingBox())!;
  const textBox = (await page.locator('.tiptap').first().boundingBox())!;
  expect(offerBox.y + offerBox.height).toBeLessThanOrEqual(textBox.y);
  expect(textBox.width).toBeGreaterThanOrEqual(350);
}

test('связи и места: редактор → панель → карточка места → карта → граф', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const stamp = Date.now().toString().slice(-6);
  const city = `Зарнеград`;
  const town = `Лунный Брод`;
  const road = `Тракт-${stamp}`;
  const title = `Связи ${stamp}`;

  // ── Данные: связи между героями фикстуры и два места с дорогой ──────────────
  sb = await serverClient();
  const { data: auth } = await sb.auth.getUser();
  const userId = auth.user!.id;
  const { data: chars } = await sb.from('characters').select('id, name, position').eq('book_id', BOOK).order('position').limit(3);
  expect(chars?.length, 'в e2e-книге должно быть минимум 3 героя').toBe(3);
  const [anei, talen, kira] = chars!;
  const pair = (x: { id: string }, y: { id: string }, la: string, lb: string, secret: boolean) => {
    const [a, b] = x.id < y.id ? [x, y] : [y, x];
    const straight = a === x;
    return { book_id: BOOK, user_id: userId, char_a_id: a.id, char_b_id: b.id, label_a: straight ? la : lb, label_b: straight ? lb : la, is_secret: secret };
  };
  const { data: rels, error: relErr } = await sb.from('character_relationships')
    .insert([pair(anei, talen, 'ученик', 'наставник', false), pair(anei, kira, 'друг детства', 'друг детства', true), pair(talen, kira, 'соперники', 'соперники', false)])
    .select('id, char_a_id, char_b_id');
  if (relErr) throw relErr;
  relationshipIds = rels!.map((r) => r.id);
  const { data: locs, error: locErr } = await sb.from('locations')
    .insert([
      { book_id: BOOK, user_id: userId, name: city, type: 'city', role: 'Город на холме', x: 0.3, y: 0.4 },
      { book_id: BOOK, user_id: userId, name: town, type: 'village', role: '', x: 0.7, y: 0.6 },
    ]).select('id, name');
  if (locErr) throw locErr;
  const cityId = locs!.find((l) => l.name === city)!.id;
  const townId = locs!.find((l) => l.name === town)!.id;
  const { data: conn, error: connErr } = await sb.from('location_connections')
    .insert({ book_id: BOOK, user_id: userId, from_id: cityId, to_id: townId, label: road, style: 'road' }).select('id').single();
  if (connErr) throw connErr;
  connectionIds = [conn!.id];

  // ── 1. Глава с героями и местом ────────────────────────────────────────────
  // Широкий экран: правая панель «Студии» стоит в ряду с листом от 1340 px (B-27).
  await page.setViewportSize({ width: 1440, height: 900 });
  const bookHref = await loginAndGetBookHref(page);
  const text = `${anei.name} пришёл в ${city}, где ${talen.name} ждал у стены. ${kira.name} осталась. Потом они ушли.`;
  const chapterId = await createChapterWithText(page, sb, bookHref, title, text);
  // Участников главы пишет клиент после сохранения текста: ждём их на сервере, иначе перезагрузка оборвёт запись.
  await expect.poll(async () => (await sb.from('chapter_characters').select('character_id').eq('chapter_id', chapterId)).data?.length, { timeout: 30_000 }).toBe(3);
  // Событие истории: к этой главе ученик становится соперником.
  const relAT = rels!.find((r) => [r.char_a_id, r.char_b_id].sort().join() === [anei.id, talen.id].sort().join())!;
  const { error: evErr } = await sb.from('character_relationship_events').insert({
    book_id: BOOK, user_id: userId, relationship_id: relAT.id, chapter_id: chapterId, label_a: 'соперник', label_b: 'соперник', is_secret: false, note: 'e2e',
  });
  if (evErr) throw evErr;

  // ── 2. Правая панель: отношения и места главы ──────────────────────────────
  await page.reload();
  await page.getByRole('button', { name: 'Принять' }).click({ timeout: 3_000 }).catch(() => {});
  const rels$ = page.locator('[aria-label="Отношения героев в этой главе"]');
  const places$ = page.locator('[aria-label="Места в этой главе"]');
  await expect(rels$).toBeVisible({ timeout: 30_000 });
  await expect(rels$).toContainText('к концу главы');
  await expect(rels$).toContainText('соперник');          // состояние на конец главы, а не «ученик»
  await expect(rels$).not.toContainText('ученик');
  await expect(rels$.getByRole('button', { name: /секретная связь/ })).toHaveCount(1);
  await expect(places$).toContainText(city);
  await expect(places$).not.toContainText(town);           // второе место в тексте не упомянуто
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-editor-panel.png` });

  // ── 3. Подсветка и карточка места по наведению ─────────────────────────────
  const mention = page.locator('.loc-mention-first', { hasText: city });
  await expect(mention).toHaveCount(1, { timeout: 15_000 });
  const box = (await mention.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
  const card = page.locator('.loc-card');
  await expect(card).toBeVisible({ timeout: 5_000 });
  await expect(card).toContainText('Город на холме');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-place-card.png` });

  // ── 4. Карточка → карта с выбранным местом, главы у локации, подпись дороги ──
  await card.getByRole('button', { name: /Показать на карте/ }).click();
  await expect(page).toHaveURL(new RegExp(`/map\\?loc=${cityId}`));
  await expect(page.locator('.map-loclist__chapter', { hasText: title })).toBeVisible({ timeout: 25_000 });
  await expect(page.locator(`[data-conn-id="${conn!.id}"] text`)).toHaveText(road);
  await expect(page.locator('input[aria-label="Название локации"]').first()).toHaveValue(city);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-map.png` });
  await page.locator('.map-loclist__chapter', { hasText: title }).first().click();
  await expect(page).toHaveURL(new RegExp(`/editor\\?chapter=${chapterId}`));

  // ── 5. Из панели — на граф, на состояние этой главы ────────────────────────
  await expect(rels$).toBeVisible({ timeout: 30_000 });
  await rels$.getByRole('button').first().click();
  await expect(page).toHaveURL(/characters\?.*view=relationships.*chapter=/);
  await expect(page.locator('.rel-atlas')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rel-atlas__edge-label', { hasText: 'соперник' }).first()).toBeVisible();
  const graphUrl = page.url();

  // ── 6. Граф на узких экранах: подписи не мельче порога, граф не вылезает ───────
  // Минимум подписи связи: до правок было около 6,6 px на планшете и 8,2 px на телефоне.
  // laptop: на 1024 px колонка кнопок масштаба ложилась на портрет соседа.
  for (const [name, w, h, minLabel] of [['laptop', 1024, 768, 9], ['tablet', 820, 1180, 9], ['tablet-small', 768, 1024, 9], ['phone', 390, 844, 9.5]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(graphUrl);
    await expect(page.locator('.rel-atlas__edge-label').first()).toBeVisible({ timeout: 20_000 });
    await page.locator('.rel-atlas').scrollIntoViewIfNeeded();
    const metrics = await page.evaluate(() => {
      const label = document.querySelector('.rel-atlas__edge-label') as SVGTextElement;
      const nm = document.querySelector('.rel-atlas__name') as SVGTextElement | null;
      const px = (el: SVGTextElement | null) => (el ? parseFloat(getComputedStyle(el).fontSize) * (el.getScreenCTM()?.a ?? 1) : 0);
      return { label: px(label), name: px(nm), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    console.log(`GRAPH ${name}: подпись связи ${metrics.label.toFixed(1)} px, имя ${metrics.name.toFixed(1)} px, горизонтальная прокрутка страницы ${metrics.overflowX}`);
    expect(metrics.overflowX, `${name}: страница не должна прокручиваться вбок`).toBeLessThanOrEqual(1);
    expect(metrics.label, `${name}: подпись связи`).toBeGreaterThanOrEqual(minLabel);
    if (SHOTS) await page.locator('.rel-atlas').screenshot({ path: `${SHOTS}/4-graph-${name}.png` });
    const problems = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const overlays = [...document.querySelectorAll('.rel-atlas__tools, .rel-atlas__heading > div')].map(box);
      const covered = [...document.querySelectorAll('.rel-atlas__portrait, .rel-atlas__name, .rel-atlas__surname')]
        .filter((el) => { const r = box(el); return overlays.some((o) => r.right > o.left && r.left < o.right && r.bottom > o.top && r.top < o.bottom); })
        .map((el) => `закрыт: ${el.textContent || el.getAttribute('class')}`);
      const frame = box(document.querySelector('.rel-graph')!);
      const cut = [...document.querySelectorAll('.rel-atlas__edge-caption')]
        .filter((el) => { const r = box(el); return r.left < frame.left - 1 || r.right > frame.right + 1 || r.top < frame.top - 1 || r.bottom > frame.bottom + 1; })
        .map((el) => `обрезана подпись: ${el.parentElement?.querySelector('.rel-atlas__edge-label')?.textContent}`);
      return [...covered, ...cut];
    });
    expect(problems, `${name}: герои не закрыты, подписи целиком`).toEqual([]);
  }

  // ── 7. Split: героев и места подсвечивают обе панели, карточки открываются ──
  await page.setViewportSize({ width: 1440, height: 900 });
  const secondId = await createChapterWithText(page, sb, bookHref, `${title} вторая`, `${talen.name} вернулся в ${town}.`);
  await page.goto(`${bookHref}/split?left=${chapterId}&right=${secondId}`);
  const inSplit = page.locator('.loc-mention-first', { hasText: town });
  await expect(page.locator('.loc-mention-first', { hasText: city })).toHaveCount(1, { timeout: 20_000 });
  await expect(inSplit).toHaveCount(1, { timeout: 15_000 });
  const hero = page.locator('.char-mention-first', { hasText: talen.name }).last();
  await expect(hero).toBeVisible();
  await expectOfferAboveSheet(page);
  await inSplit.hover();
  await expect(page.locator('.loc-card')).toContainText(town, { timeout: 5_000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/5-split.png` });
  // Открытая карточка лежит поверх текста: уводим мышь, как сделал бы автор.
  await page.mouse.move(5, 5);
  await expect(page.locator('.loc-card')).toBeHidden({ timeout: 5_000 });
  await hero.hover();
  await expect(page.locator('body > .ym-hide-content:not(.loc-card)', { hasText: talen.name })).toBeVisible({ timeout: 5_000 });

  await page.goto(`${bookHref}/focus?chapter=${chapterId}`);
  await expect(page.locator('.sheet, .tiptap').first()).toBeVisible({ timeout: 20_000 });
  await expectOfferAboveSheet(page);
  await expect(page.locator('.loc-mention-first, .char-mention-first')).toHaveCount(0); // в фокусе подсветки нет

  // ── 8. Телефон: карточка места по касанию, в пределах экрана ────────────────
  const phone = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const touch = await phone.newPage();
  await loginAndGetBookHref(touch);
  await touch.goto(`${bookHref}/editor?chapter=${chapterId}`);
  // Только касания: после клика мышью виртуальный курсор остаётся на месте и «уводит» наведение из текста.
  await touch.getByRole('button', { name: 'Принять' }).tap({ timeout: 3_000 }).catch(() => {});
  const tapped = touch.locator('.loc-mention-first', { hasText: city });
  await expect(tapped).toBeVisible({ timeout: 30_000 });
  await tapped.tap();
  const touchCard = touch.locator('.loc-card');
  await expect(touchCard).toBeVisible({ timeout: 5_000 });
  const cardBox = (await touchCard.boundingBox())!;
  expect(cardBox.x).toBeGreaterThanOrEqual(0);
  expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(390);
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(844);
  if (SHOTS) await touch.screenshot({ path: `${SHOTS}/6-phone-card.png` });
  await touch.locator('textarea.sheet-title').first().tap();
  await expect(touchCard).toBeHidden({ timeout: 5_000 });
  await tapped.tap();
  await touchCard.getByRole('button', { name: /Показать на карте/ }).tap();
  await expect(touch).toHaveURL(new RegExp(`/map\\?loc=${cityId}`));
  await phone.close();
});
