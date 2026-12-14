import { test, expect } from '@playwright/test';
import { productionCsp } from './productionCsp';

for (const [host, csp] of productionCsp()) {
  test(`VK ID button is always visible and accessible with ${host} CSP even with adblocker`, async ({ page }) => {
    // Симулируем жесткий блокировщик рекламы/трекеров (блокировка unpkg и трекеров VK)
    await page.route('**/*unpkg.com/**', (route) => route.abort());
    await page.route('**/*stat_events_vkid_sdk/**', (route) => route.abort());

    await page.route('**/login', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
    });

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/login');

    // Кнопка входа через VK ID должна быть видна
    const vkButton = page.locator('button:has-text("Войти через VK ID")');
    await expect(vkButton).toBeVisible({ timeout: 15_000 });
    await expect(vkButton).toBeEnabled();

    // Не должно быть ошибок CSP
    expect(errors.filter((message) => /eval|content security policy/i.test(message))).toEqual([]);
  });
}
