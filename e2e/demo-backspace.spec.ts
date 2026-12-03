import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

// jsdom не выполняет нативное удаление, поэтому проверка живёт в настоящем браузере.
test('Backspace удаляет ровно один символ и не заносит переносы в текст', async ({ page }) => {
  await page.goto('/demo');
  const paragraph = page.locator('.tiptap p', { hasText: 'узна' }).first();
  await expect(paragraph).toBeVisible();
  await paragraph.click();
  await page.keyboard.press('End');

  const text = () => page.evaluate(() =>
    (document.querySelector('.tiptap') as unknown as { editor: { state: { doc: { textContent: string } } } })
      .editor.state.doc.textContent);

  const before = await text();
  for (let i = 0; i < 40; i++) await page.keyboard.press('Backspace');

  const after = await text();
  expect(after).not.toContain('­');
  expect(before.length - after.length).toBe(40);
});
