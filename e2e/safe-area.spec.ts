import { test, expect, type Page } from '@playwright/test';

// T-7: безопасные зоны iPhone. Playwright не умеет задавать env(safe-area-inset-*),
// поэтому подставляем значения реального iPhone прямо в отдаваемые dev-сервером модули и CSS.
// Это проверяет вёрстку (элементы не залезают под жестовую полосу и вырез), но не заменяет
// приёмку в Safari на устройстве — см. docs/roadmap.md, T-7.
type Insets = { top: number; right: number; bottom: number; left: number };

async function withInsets(page: Page, insets: Insets, baseURL: string) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (!/\.(tsx?|css|jsx?)(\?|$)/.test(url.pathname + url.search) && !url.pathname.endsWith('.css')) return route.continue();
    try {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /env\(safe-area-inset-(top|right|bottom|left),\s*0px\)/g,
        (_match, side: keyof Insets) => `${insets[side]}px`,
      );
      await route.fulfill({ response, body });
    } catch {
      // страница закрылась посреди запроса — для теста это не ошибка
    }
  });
}

const cases: { name: string; viewport: { width: number; height: number }; insets: Insets }[] = [
  { name: 'iPhone, портрет', viewport: { width: 390, height: 844 }, insets: { top: 47, right: 0, bottom: 34, left: 0 } },
  { name: 'iPhone, ландшафт', viewport: { width: 844, height: 390 }, insets: { top: 0, right: 47, bottom: 21, left: 47 } },
];

for (const { name, viewport, insets } of cases) {
  test.describe(name, () => {
    test.beforeEach(async ({ page, baseURL }) => {
      await page.setViewportSize(viewport);
      await withInsets(page, insets, baseURL!);
    });

    test('cookie-баннер не залезает под жестовую полосу и вырез', async ({ page }) => {
      await page.goto('/demo');
      const banner = page.locator('.cookie-banner');
      await expect(banner).toBeVisible();
      // Подложка баннера может уходить под жестовую полосу (на мобильном это bottom sheet),
      // поэтому проверяем содержимое: текст и кнопки.
      const content = await banner.evaluate((node) => [...node.querySelectorAll('*')]
        .filter((el) => el.children.length === 0 || el.tagName === 'BUTTON' || el.tagName === 'A')
        .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
        .map(({ left, right, bottom }) => ({ left, right, bottom })));
      expect(content.length).toBeGreaterThan(0);
      for (const item of content) {
        expect(item.bottom).toBeLessThanOrEqual(viewport.height - insets.bottom + 0.5);
        expect(item.left).toBeGreaterThanOrEqual(insets.left - 0.5);
        expect(item.right).toBeLessThanOrEqual(viewport.width - insets.right + 0.5);
      }
    });

    test('статус-бар редактора: содержимое вне зоны жестов и выреза', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
      await page.goto('/demo');
      const status = page.locator('.status');
      await expect(status).toBeVisible();
      const bar = (await status.boundingBox())!;
      expect(bar.height).toBeGreaterThanOrEqual(30 + insets.bottom - 0.5);
      expect(bar.y + bar.height).toBeLessThanOrEqual(viewport.height + 0.5);

      const edges = () => status.evaluate((node) => {
        const rects = [...node.children].map((child) => child.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
        return {
          firstLeft: Math.min(...rects.map((r) => r.left)),
          lastRight: Math.max(...rects.map((r) => r.right)),
          lowest: Math.max(...rects.map((r) => r.bottom)),
        };
      });

      // Начало ленты: левый элемент не под вырезом.
      await status.evaluate((node) => { node.scrollLeft = 0; });
      const atStart = await edges();
      expect(atStart.firstLeft).toBeGreaterThanOrEqual(insets.left - 0.5);
      expect(atStart.lowest).toBeLessThanOrEqual(viewport.height - insets.bottom + 0.5);

      // Лента прокручивается: после прокрутки в конец последний элемент не под вырезом.
      await status.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
      const atEnd = await edges();
      expect(atEnd.lastRight).toBeLessThanOrEqual(viewport.width - insets.right + 0.5);
    });
  });
}
