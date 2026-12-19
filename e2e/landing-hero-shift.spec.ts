import { test, expect } from '@playwright/test';

// G-16: положение заголовка героя не должно зависеть от метрик шрифтов надписи над ним.
// Пререндер рисуется запасным шрифтом, а React вставляет h1 заново уже после прихода
// веб-шрифтов. Сдвига на полпикселя хватает, чтобы площадь округлённого прямоугольника выросла
// на строку пикселей: браузер считает новый h1 крупнее и переносит на него LCP (на ~1,6 с позже).
const SCREENS = [
  { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { viewport: { width: 1440, height: 900 } },
];

const FONTS = ['serif', 'monospace', 'Arial', '"Times New Roman"'];

for (const screen of SCREENS) {
  test.describe(`${screen.viewport.width}px`, () => {
    test.use(screen);

    test('заголовок героя не сдвигается при смене шрифтов над ним', async ({ page }) => {
      await page.route('**/*', (route) =>
        new URL(route.request().url()).hostname === '127.0.0.1'
          ? route.continue()
          : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
      await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
      await page.goto('/');
      // На сборке с пререндером первый h1 сначала лежит в слое: мерить после подмены, иначе замер
      // попадает на уже удалённый элемент.
      await expect(page.locator('#prerender')).toHaveCount(0);
      const heading = page.locator('h1').first();
      // На dev-сервере пререндера нет, и герой въезжает анимацией: мерить после неё.
      await expect(heading).toHaveCSS('transform', 'none');
      await expect(heading).toHaveCSS('opacity', '1');

      const top = () => heading.evaluate((el) => el.getBoundingClientRect().top);
      const initial = await top();
      const style = await page.addStyleTag({ content: '/* подмена шрифтов */' });
      for (const font of FONTS) {
        await style.evaluate((el, value) => {
          el.textContent = `* { --font-mono: ${value} !important; --font-sans: ${value} !important; }`;
        }, font);
        expect(await top(), font).toBe(initial);
      }
    });
  });
}
