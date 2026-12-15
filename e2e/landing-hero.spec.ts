import { test, expect, type Page } from '@playwright/test';

// Первый экран лендинга: окно редактора с карточкой героя и плашка про куки.
test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
});

async function openLanding(page: Page) {
  await page.goto('/');
  // На dev-сервере пререндера нет, и герой въезжает анимацией по очереди: мерить после последнего.
  const parts = page.locator('.lnd-hero-text > *');
  await expect(parts).toHaveCount(4); // all() сам страницу не ждёт
  for (const part of await parts.all()) {
    await expect(part).toHaveCSS('opacity', '1');
    await expect(part).toHaveCSS('transform', 'none');
  }
  await page.evaluate(() => document.fonts.ready);
}

async function box(page: Page, selector: string) {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();
  return found!;
}

type Box = Awaited<ReturnType<typeof box>>;
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('телефон 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('имя и карточка героя видны над плашкой про куки', async ({ page }) => {
    await openLanding(page);
    await expect(page.locator('.cookie-banner')).toBeVisible();
    const banner = await box(page, '.cookie-banner');
    const name = await box(page, '.lnd-hero-name');
    const card = await box(page, '.lnd-hero-card');
    expect(name.y + name.height).toBeLessThan(banner.y);
    expect(card.y + card.height).toBeLessThan(banner.y);
  });
});

test('1440×900: плашка стоит слева и не закрывает подпись под окном', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openLanding(page);
  await expect(page.locator('.cookie-banner')).toBeVisible();
  expect(overlaps(await box(page, '.cookie-banner'), await box(page, '.lnd-hero-caption'))).toBe(false);
});

test('1280×720: плашка не закрывает кнопки и строку под ними', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openLanding(page);
  await expect(page.locator('.cookie-banner')).toBeVisible();
  const banner = await box(page, '.cookie-banner');
  expect(overlaps(banner, await box(page, '.lnd-hero-actions'))).toBe(false);
  expect(overlaps(banner, await box(page, '.lnd-hero-note'))).toBe(false);
});

test('320px: без горизонтальной прокрутки, карточка в пределах экрана', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openLanding(page);
  // Меряем содержимое, а не окно: обёртка лендинга прячет горизонтальное переполнение.
  const widest = await page.evaluate(() => Math.max(
    document.documentElement.scrollWidth,
    ...[...document.querySelectorAll('.lnd-header *, .lnd-hero-grid *')].map((el) => el.getBoundingClientRect().right),
  ));
  expect(widest).toBeLessThanOrEqual(320);
  const card = await box(page, '.lnd-hero-card');
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(320);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`${viewport.width}px: без картинки кнопки не сдвигаются и место под окно остаётся`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openLanding(page);
    const actions = await box(page, '.lnd-hero-actions');
    const frame = await box(page, '.lnd-hero-frame');

    await page.route('**/hero/*', (route) => route.abort());
    await page.reload();
    await openLanding(page);
    expect((await box(page, '.lnd-hero-actions')).y).toBe(actions.y);
    expect((await box(page, '.lnd-hero-frame')).height).toBe(frame.height);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
test(`${viewport.width}px, светлая тема: окно и карточка тёмные, тень светлая`, async ({ page }) => {
  const colors = () => page.evaluate(() => [
    getComputedStyle(document.querySelector('.lnd-hero-frame')!).backgroundColor,
    getComputedStyle(document.querySelector('.lnd-hero-card .ym-hide-content')!).backgroundColor,
  ]);
  const shadow = () => page.locator('.lnd-hero-frame').evaluate((el) => getComputedStyle(el).boxShadow);
  await page.setViewportSize(viewport);
  await openLanding(page);
  const dark = await colors();
  const darkShadow = await shadow();

  await page.evaluate(() => localStorage.setItem('as-theme', 'light'));
  await page.reload();
  await openLanding(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await colors()).toEqual(dark);
  // Окно лежит на светлом листе: тёмная тень на нём читается грязью.
  expect(await shadow()).not.toBe(darkShadow);
});
}
