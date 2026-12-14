import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page, baseURL }) => {
  // Demo state is in memory; prevent every external request, including database calls.
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

test('demo links a name in the text to a character card without touching the database', async ({ page }) => {
  const characterRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/rest\/v1\/(characters|chapter_characters)\b/.test(request.url())) characterRequests.push(request.url());
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');

  const mention = page.locator('.tiptap [data-char-id]', { hasText: 'Иней' }).first();
  await expect(mention).toBeVisible();

  await mention.hover();
  const open = page.getByRole('button', { name: 'Открыть карточку →' });
  await expect(open).toBeVisible();
  await open.click();

  const dialog = page.getByRole('dialog', { name: 'Раздел доступен в студии' });
  await expect(dialog).toBeVisible();
  await expect(open).toBeHidden();
  await expect(page).toHaveURL(/\/demo$/);
  await dialog.getByRole('button', { name: 'Продолжить в демо' }).click();
  // Кнопка карточки уже удалена: фокус возвращается в текст, а не пропадает.
  await expect(page.locator('.tiptap')).toBeFocused();

  // Та же кнопка в досье правой панели.
  await page.getByRole('button', { name: 'Иней Ворон (POV)' }).click();
  await page.getByRole('button', { name: 'В картотеку →' }).click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/demo$/);

  expect(characterRequests).toEqual([]);
});
