import { test, expect, type Page } from '@playwright/test';

// На странице плавная прокрутка: ждём, пока scrollY перестанет меняться.
async function settleScroll(page: Page) {
  let previous = -1;
  await expect.poll(async () => {
    const current = await page.evaluate(() => Math.round(window.scrollY));
    const stable = current === previous;
    previous = current;
    return stable;
  }, { intervals: [250], timeout: 10_000 }).toBe(true);
}

// Нижние секции лендинга отложены через content-visibility: auto (.lnd-defer).
// Проверяем, что это не ломает якоря из шапки и что содержимое реально появляется при прокрутке.
test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`якоря #pricing и #faq приводят к видимой секции (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.locator('h1').first()).toBeVisible();

    for (const id of ['pricing', 'faq']) {
      await page.evaluate((target) => { location.hash = target; }, id);
      await settleScroll(page);
      const section = page.locator(`section#${id}`);
      await expect(section).toBeInViewport();
      const box = (await section.boundingBox())!;
      expect(box.height).toBeGreaterThan(150);
    }
  });
}

// Читатель щёлкает по шапке: секции выше цели ещё не отрисованы, а раздел должен встать под шапку.
test('щелчок по ссылке в шапке приводит к началу раздела', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation').getByRole('link', { name: 'Вопросы' }).click();
  await settleScroll(page);
  // html { scroll-padding-top: 96px }
  const top = (await page.locator('section#faq').boundingBox())!.y;
  expect(Math.abs(top - 96)).toBeLessThan(20);
});

test('футер и последняя секция отрисовываются после прокрутки вниз', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  // Как у читателя: прокручиваем вниз по экрану, пока секции дорисовываются и страница дорастает.
  for (let step = 0; step < 40; step++) {
    const atBottom = await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 0.9);
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    });
    await page.waitForTimeout(150);
    if (atBottom) break;
  }
  await settleScroll(page);
  const footer = page.locator('footer').last();
  await expect(footer).toBeInViewport();
  expect((await footer.boundingBox())!.height).toBeGreaterThan(40);
});

// Типичный путь по общей ссылке: страница открывается сразу с якорем, а секции выше цели ещё не отрисованы.
for (const id of ['pricing', 'faq']) {
  test(`холодная загрузка /#${id} приводит к нужной секции`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/#${id}`);
    const section = page.locator(`section#${id}`);
    await expect(section).toBeAttached();
    // Лендинг рисуется после определения сессии, и только тогда приложение прокручивает к якорю.
    await expect(section).toBeInViewport({ timeout: 10_000 });
    await settleScroll(page);
    await expect(section).toBeInViewport();
    expect((await section.boundingBox())!.height).toBeGreaterThan(150);
  });
}
