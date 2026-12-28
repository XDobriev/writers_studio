import { test, expect } from '@playwright/test';

// Планшет: кнопки 44 px не должны вытеснять с экрана ни форматирование, ни переключатель режимов.
test.use({ hasTouch: true, isMobile: true });

for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
  test(`панель редактора на планшете ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/demo');
    for (const name of [/^Жирный/, /^Подчёркнутый/, /^Студия/, /^Рукопись/, /^Фокус/]) {
      const button = page.locator('.editor-toolbar').getByRole('button', { name });
      await expect(button).toBeInViewport({ ratio: 1, timeout: 20_000 });
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });
}
