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

test('desktop formatting is centered above the manuscript in each editing mode', async ({ page }) => {
  await page.setViewportSize({ width: 1854, height: 900 });
  await page.goto('/demo');
  await expect(page.locator('.tiptap')).toBeVisible();

  const sheet = page.locator('.sheet');
  const firstTool = page.getByRole('button', { name: 'Отменить (Ctrl+Z)', exact: true });
  const lastTool = page.getByRole('button', { name: 'Ссылка', exact: true });
  const studioMode = page.getByRole('button', { name: /^Студия —/ });

  for (const mode of [/^Студия —/, /^Рукопись —/, /^Заметки —/]) {
    await page.getByRole('button', { name: mode }).click();
    await expect.poll(async () => {
      const [paper, first, last] = await Promise.all([
        sheet.boundingBox(), firstTool.boundingBox(), lastTool.boundingBox(),
      ]);
      return Math.abs((first!.x + last!.x + last!.width) / 2 - (paper!.x + paper!.width / 2));
    }).toBeLessThanOrEqual(1);
    await expect(firstTool).toBeInViewport({ ratio: 1 });
    await expect(lastTool).toBeInViewport({ ratio: 1 });
    expect((await lastTool.boundingBox())!.x + (await lastTool.boundingBox())!.width)
      .toBeLessThan((await studioMode.boundingBox())!.x);
  }
});

test('demo explains a closed section and keeps the draft until the visitor chooses signup', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');
  const editor = page.locator('.tiptap');
  await editor.press('End');
  await page.keyboard.insertText('Локальный черновик');
  await expect(editor).toContainText('Локальный черновик');

  // Персонажи и карта в демо открыты (G-21); диалог объясняет остальные разделы.
  const closed = page.getByRole('navigation', { name: 'Разделы книги' }).getByRole('link', { name: 'Хронология' });
  await closed.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Хронология' });
  await expect(page).toHaveURL(/\/demo$/);
  await expect(dialog).toHaveAccessibleDescription(/События истории по порядку.*после бесплатной регистрации/);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(closed).toBeFocused();

  await closed.click();
  await dialog.getByRole('button', { name: 'Продолжить в демо' }).click();
  await expect(dialog).toBeHidden();
  await expect(editor).toContainText('Локальный черновик');

  await closed.click();
  await dialog.getByRole('link', { name: 'Начать свою книгу бесплатно' }).click();
  await expect(page).toHaveURL(/\/login\?tab=signup$/);
});

test('demo explains notes instead of leaving for signup with the draft lost', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');
  const editor = page.locator('.tiptap');
  await editor.press('End');
  await page.keyboard.insertText('Локальный черновик');
  const dialog = page.getByRole('dialog', { name: 'Заметки' });
  await page.locator('.btn--primary', { hasText: 'Добавить заметку' }).click();
  await dialog.getByRole('button', { name: 'Продолжить в демо' }).click();
  // Alt+N открывал форму, и «Сохранить» отправляло заметку в базу.
  for (let i = 0; i < 2; i++) {
    await expect(dialog).toBeHidden();
    await editor.press('Alt+n');
    await expect(dialog).toBeFocused();
    await page.keyboard.press('Escape');
  }
  await expect(dialog).toBeHidden();
  await expect(page.locator('.rp textarea, aside textarea')).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo$/);
  await expect(editor).toContainText('Локальный черновик');
});

test('demo explains a closed section above the mobile navigation drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Главы', exact: true }).click();
  const navigation = page.getByRole('dialog', { name: 'Навигация' });
  await navigation.getByRole('link', { name: 'Хронология' }).click();

  const dialog = page.getByRole('dialog', { name: 'Хронология' });
  await expect(page).toHaveURL(/\/demo$/);
  await dialog.getByRole('button', { name: 'Продолжить в демо' }).click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Хронология' })).toBeFocused();
});

for (const width of [320, 360, 390, 480, 659, 660, 768, 1040, 1920]) {
  test(`demo banner keeps the signup button whole and next to its text (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/demo');
    const text = page.getByText('Пишите прямо в тексте, изменения не сохранятся.');
    const cta = page.getByRole('link', { name: 'Начать свою книгу бесплатно' });
    await expect(cta).toBeInViewport({ ratio: 1 });
    const [t, b] = [(await text.boundingBox())!, (await cta.boundingBox())!];
    // На широком экране у правого края кнопку не замечали.
    if (width >= 660) expect(b.x - (t.x + t.width)).toBeLessThanOrEqual(24);
    // На телефоне кнопка в одной строке с названием, текст под ними.
    if (width < 660) expect(b.y).toBeLessThan(12);
    // Текст читается целиком, а не обрывается многоточием.
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

const viewports = [
  [320, 568], [360, 640], [375, 667], [390, 844], [412, 915],
  [479, 800], [480, 800], [568, 320], [639, 800], [640, 800],
  [667, 375], [767, 1024], [768, 1024], [769, 1024], [844, 390],
  [1023, 768], [1024, 600], [1024, 768], [1280, 720], [1366, 768],
  [1440, 900], [1920, 1080], [2560, 1440], [3840, 2160],
];

for (const [width, height] of viewports) {
  test(`demo toolbar link stays clickable and within viewport (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/demo');
    await expect(page.locator('.tiptap')).toBeVisible();
    await page.getByRole('button', { name: 'Ссылка', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Адрес ссылки' });
    await expect(input).toBeVisible();
    const popup = await input.locator('..').boundingBox();
    expect(popup).not.toBeNull();
    expect(popup!.x).toBeGreaterThanOrEqual(8);
    expect(popup!.x + popup!.width).toBeLessThanOrEqual(width - 8);
    expect(popup!.y).toBeGreaterThanOrEqual(0);
    expect(popup!.y + popup!.height).toBeLessThanOrEqual(height);
  });
}
