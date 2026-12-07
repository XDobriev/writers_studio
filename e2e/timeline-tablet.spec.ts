import { test, expect, loginAndGetBookHref } from './fixtures';

// Планшет: список десктопный, но нажимают пальцем — крестик удаления не меньше 44 px.
test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

test('timeline на планшете: удаление события не меньше 44 px', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);
  await page.goto(bookHref + '/timeline');

  const del = page.getByRole('button', { name: 'Удалить событие' }).first();
  await expect(del).toBeVisible({ timeout: 20_000 });
  const box = await del.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
});
