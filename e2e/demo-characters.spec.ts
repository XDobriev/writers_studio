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

  const heading = page.getByRole('heading', { level: 1, name: 'Иней Ворон' });
  await expect(heading).toBeVisible();
  await expect(open).toBeHidden();
  await expect(page).toHaveURL(/\/demo\?view=characters&char=/);
  const mentions = page.getByRole('article').filter({ hasText: 'Упоминания в главах' });
  await expect(mentions.getByRole('button').first()).toBeVisible();
  await page.getByRole('navigation', { name: 'Разделы книги' }).getByRole('link', { name: 'Манускрипт' }).click();
  await expect(page).toHaveURL(/\/demo$/);

  // Та же карточка из досье правой панели.
  await page.getByRole('button', { name: 'Иней Ворон (POV)' }).click();
  await page.getByRole('button', { name: 'В картотеку →' }).click();
  await expect(heading).toBeVisible();

  expect(characterRequests).toEqual([]);
});

test('demo keeps the draft while the visitor looks at characters and the map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');
  const editor = page.locator('.tiptap');
  await editor.press('End');
  await page.keyboard.insertText('Локальный черновик');

  // Сразу, не дожидаясь никаких пауз: редактор размонтируется вместе с переходом.
  const sections = page.getByRole('navigation', { name: 'Разделы книги' });
  const current = sections.locator('[aria-current="page"]');
  await expect(current).toHaveText('Манускрипт');
  await sections.getByRole('link', { name: 'Персонажи' }).click();
  await expect(current).toHaveText('Персонажи');
  await sections.getByRole('link', { name: 'Карта мира' }).click();
  await expect(current).toHaveText('Карта мира');
  await sections.getByRole('link', { name: 'Манускрипт' }).click();

  await expect(editor).toContainText('Локальный черновик');
});

test('demo opens a chapter from the menu beside the map, where chapters are read-only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo?view=map');
  const chapters = page.getByRole('navigation', { name: 'Главы книги' });
  await expect(chapters.getByText('Тишина в Корне')).toBeVisible();
  await expect(chapters.getByRole('button', { name: /Новая глава|Статус главы/ })).toHaveCount(0);
  await chapters.getByText('Письмо из Корны').click();
  await expect(page).toHaveURL(/\/demo\?chapter=2$/);
  await expect(page.locator('.tiptap')).toBeVisible();
  await expect(chapters.locator('.sb-item--on')).toContainText('Письмо из Корны');
});

test('demo keeps keyboard focus in the menu and moves it into an opened chapter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');
  await expect(page.locator('.tiptap')).toBeVisible();
  const sections = page.getByRole('navigation', { name: 'Разделы книги' });
  for (const name of ['Персонажи', 'Карта мира', 'Манускрипт', 'Карта мира']) {
    await sections.getByRole('link', { name }).press('Enter');
    await expect(sections.locator('[aria-current="page"]')).toHaveText(name);
    await expect(sections.getByRole('link', { name })).toBeFocused();
  }
  // Два нажатия подряд, пока первый переход ещё идёт.
  await sections.getByRole('link', { name: 'Манускрипт' }).press('Enter');
  await sections.getByRole('link', { name: 'Карта мира' }).press('Enter');
  await expect(sections.locator('[aria-current="page"]')).toHaveText('Карта мира');
  await expect(sections.getByRole('link', { name: 'Карта мира' })).toBeFocused();
  await page.getByRole('navigation', { name: 'Главы книги' }).getByRole('button', { name: 'Письмо из Корны' }).press('Enter');
  await expect(page.locator('.tiptap')).toBeFocused();
});

for (const view of ['characters', 'map']) {
  test(`demo section bar fits a phone screen (${view})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/demo?view=${view}`);

    await expect(page.getByRole('link', { name: 'Своя книга' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('navigation', { name: 'Разделы демо' }).getByRole('link', { name: 'Текст' })).toBeInViewport({ ratio: 1 });
    if (view === 'map') {
      await expect(page.getByText('Перетащите карту')).toBeVisible();
      await expect(page.getByText(/колесо мыши/)).toHaveCount(0);
    }
  });
}

for (const [width, height] of [[320, 454], [320, 568], [667, 375], [820, 1180], [1023, 768]]) {
  test(`demo map keeps every place clear of the hint and road names (${width}×${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/demo?view=map');
    const hint = page.getByText('Перетащите карту');
    await expect(hint).toBeVisible();
    await expect(page.locator('g[data-loc-id] text[font-weight="500"]')).toHaveCount(5);
    const overlaps = await page.evaluate(() => {
      const rect = (el: Element) => el.getBoundingClientRect();
      const cross = (a: DOMRect, b: DOMRect) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const hintEl = [...document.querySelectorAll('div')].filter((d) => d.textContent?.startsWith('Перетащите карту')).pop()!;
      const covers = [hintEl, ...document.querySelectorAll('g[data-conn-id] text')];
      return [...document.querySelectorAll('g[data-loc-id] text[font-weight="500"]')].flatMap((name) =>
        covers.filter((c) => cross(rect(name), rect(c))).map((c) => `${name.textContent} × ${c.textContent}`));
    });
    expect(overlaps).toEqual([]);
  });
}
