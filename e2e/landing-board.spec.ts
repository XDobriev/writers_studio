import { test, expect, type Page } from '@playwright/test';

// Живая доска глав на лендинге: карточки переставляются мышью, пальцем и с клавиатуры.
test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

async function openBoard(page: Page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  // На собранном сайте сначала стоит пререндер: дождаться, пока его сменит живая страница.
  await expect(page.locator('#prerender')).toHaveCount(0);
  const board = page.locator('.lnd-board');
  await board.scrollIntoViewIfNeeded();
  await expect(board.locator('.lnd-board__card[role="button"]')).toHaveCount(6);
  await board.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  return board;
}

async function centers(page: Page) {
  const boxes = await page.locator('.lnd-board__card').evaluateAll((all) => all.map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }));
  return { from: boxes[3], to: boxes[0] };
}

const RESULT = '«Дорога вдоль Тихой» теперь глава 1';

test('мышь переносит карточку, и глава получает новый номер', async ({ page }) => {
  const board = await openBoard(page);
  const { from, to } = await centers(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(board.locator('.lnd-board__foot p')).toHaveText(RESULT);
  await expect(board.locator('.lnd-board__card').first()).toContainText('Гл. 01');
});

test('с клавиатуры карточка переставляется и фокус остаётся на ней', async ({ page }) => {
  const board = await openBoard(page);
  await board.locator('.lnd-board__card').first().focus();
  await page.keyboard.press('Space');
  await expect(board.locator('li[data-dragging]')).toHaveCount(1);
  // dnd-kit слушает стрелки не сразу, а через setTimeout после взятия: человек так быстро не жмёт, тест — жмёт.
  await page.waitForTimeout(150);
  await page.keyboard.press('ArrowRight');
  await expect(board.locator('li[data-dragging]')).toContainText('Гл. 02');
  await page.keyboard.press('Space');
  await expect(board.locator('.lnd-board__foot p')).toHaveText('«Город, которого нет» теперь глава 2');
  await expect(page.locator(':focus')).toContainText('Город, которого нет');
});

test.describe('телефон', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('удержание переносит карточку, быстрый жест прокручивает страницу', async ({ page }) => {
    const board = await openBoard(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

    let { from, to } = await centers(page);
    const before = await page.evaluate(() => scrollY);
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 8; i++) await touch('touchMove', from.x, from.y - i * 15);
    await touch('touchEnd');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 40);
    await expect(board.locator('.lnd-board__foot p')).toContainText('Удержите карточку');

    await board.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    ({ from, to } = await centers(page));
    await touch('touchStart', from.x, from.y);
    await page.waitForTimeout(300);
    for (let i = 1; i <= 12; i++) await touch('touchMove', from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
    await touch('touchEnd');
    await expect(board.locator('.lnd-board__foot p')).toHaveText(RESULT);
  });
});
