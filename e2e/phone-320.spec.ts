import { test, expect } from '@playwright/test';
import { BOOK_ID, CHAPTER_ID, sampleBook, useFakeSupabase } from './fakeSupabase';

// B-72: самый узкий телефон, 320 px. Сервер подменён, в боевую базу тест не ходит.
test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
test.setTimeout(45_000);

test('карта: все кнопки над ней видны целиком и не меньше 44 px', async ({ page, context, baseURL }) => {
  await useFakeSupabase(context, baseURL!, sampleBook());
  await page.goto(`/books/${BOOK_ID}/map`);
  await expect(page.getByRole('button', { name: 'Скачать PNG' })).toBeVisible({ timeout: 30_000 });
  const boxes = await page.locator('.map-tb button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes).toHaveLength(7);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(43.5);
    expect(box.height).toBeGreaterThanOrEqual(43.5);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
  }
});

test('карта: двойное касание открывает новое место с курсором в названии', async ({ page, context, baseURL }) => {
  await useFakeSupabase(context, baseURL!, { ...sampleBook(), locations: [
    { id: '00000000-0000-4000-8000-00000000e001', book_id: BOOK_ID, name: 'Маяк', type: 'city', x: 0.1, y: 0.1, role: '', description: '', size: 1, created_at: '', updated_at: '' },
  ] });
  await page.goto(`/books/${BOOK_ID}/map`);
  await expect(page.locator('svg[viewBox="0 0 1600 900"]')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.touchscreen.tap(160, 300);
  await page.waitForTimeout(120);
  await page.touchscreen.tap(160, 300);
  const name = page.getByRole('textbox', { name: 'Название локации' });
  await expect(name).toBeFocused();
  await page.waitForTimeout(300);
  await expect(name).toBeFocused();
});

for (const state of ['сбой сохранения', 'офлайн'] as const) {
  test(`редактор: ${state} — подпись видна целиком`, async ({ page, context, baseURL }) => {
    await useFakeSupabase(context, baseURL!, sampleBook());
    await page.goto(`/books/${BOOK_ID}/editor?chapter=${CHAPTER_ID}`);
    const text = page.locator('.ProseMirror[contenteditable="true"]').first();
    await expect(text).toContainText('Первая строка.', { timeout: 30_000 });
    const bar = page.locator('.status');
    await expect(bar).toContainText('сегодня');
    if (state === 'офлайн') await context.setOffline(true);
    else await context.route(/\/rest\/v1\/chapters/, (route) => (route.request().method() === 'PATCH'
      ? route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"code":"22000","message":"no"}' })
      : route.fallback()));
    await text.tap();
    await page.keyboard.type('Дождь');
    await expect(bar).toContainText(state === 'офлайн' ? /Сохранено локально · \d\d:\d\d/ : 'Изменения не отправлены', { timeout: 15_000 });
    await expect(bar).not.toContainText('сегодня');
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test('редактор: клавиатура сдвинула страницу — плашка о сбое остаётся на виду, «Повторить» нажимается', async ({ page, context, baseURL }) => {
  // Клавиатуры в эмуляции нет. Она закрывает низ экрана и сдвигает видимую часть: это и подставляем.
  await page.addInitScript(() => {
    const view = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, width: 320, height: 568, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: view });
    Object.assign(window, { keyboard: (height: number, offsetTop: number) => {
      Object.assign(view, { height, offsetTop });
      view.dispatchEvent(new Event('resize'));
    } });
  });
  const keyboard = (height: number, top: number) => page.evaluate(
    ([h, t]) => (window as unknown as { keyboard: (h: number, t: number) => void }).keyboard(h, t), [height, top]);
  await useFakeSupabase(context, baseURL!, sampleBook());
  let sent = 0;
  await context.route(/\/rest\/v1\/chapters/, (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    sent++;
    return route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"code":"22000","message":"no"}' });
  });
  await page.goto(`/books/${BOOK_ID}/editor?chapter=${CHAPTER_ID}`);
  const text = page.locator('.ProseMirror[contenteditable="true"]').first();
  await expect(text).toContainText('Первая строка.', { timeout: 30_000 });
  await keyboard(315, 220);
  await text.tap();
  await page.keyboard.type('Дождь');
  const banner = page.locator('.save-banner--error');
  await expect(banner).toBeVisible({ timeout: 15_000 });
  expect((await banner.boundingBox())!.y).toBeCloseTo(220, 0);
  const before = sent;
  await banner.getByRole('button', { name: 'Повторить' }).tap();
  await expect.poll(() => sent).toBeGreaterThan(before);

  await keyboard(568, 0);
  expect((await banner.boundingBox())!.y).toBeLessThan(150);
});
