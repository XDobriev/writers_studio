import { test, expect, type Page } from '@playwright/test';

// Путь незнакомого посетителя: знакомство, разделы, прямые ссылки, уход к своей книге.
// Демо живёт в памяти вкладки: наружу не уходит ни один запрос.
let outside: string[];
test.beforeEach(async ({ page, baseURL }) => {
  outside = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (new URL(url).origin === new URL(baseURL!).origin) return route.continue();
    outside.push(url);
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

// Первое открытие раздела грузит его код: на холодном сервере это дольше пяти секунд.
const LOADING = { timeout: 20_000 };
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 });
const guide = (page: Page) => page.getByRole('region', { name: 'Попробуйте сами' });
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('three real actions lead to the visitor’s own book', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo?utm_source=dzen');
  const iney = page.locator('.tiptap [data-char-id]', { hasText: 'Иней' }).first();
  await guide(page).getByRole('button', { name: 'Нажмите на имя Иней Ворон' }).click();
  await expect(guide(page)).toContainText('0 из 3'); // подсказка подводит к действию, а не засчитывает его
  await iney.click();
  await expect(guide(page)).toContainText('1 из 3');

  await guide(page).getByRole('button', { name: 'Проследите её отношения с Лето' }).click();
  await expect(page).toHaveURL(/utm_source=dzen.*pair=leto&at=3/);
  await expect(page.locator('.rel-timeline')).toContainText('Проводник', LOADING);
  await expect(guide(page)).toContainText('2 из 3');

  await guide(page).getByRole('button', { name: 'Найдите на карте исчезнувшую Корну' }).click();
  await expect(guide(page)).toContainText('2 из 3');
  await page.locator('[data-loc-id]', { hasText: 'Корна' }).first().click();
  await expect(guide(page)).toContainText('3 из 3');
  await expect(page).toHaveURL(/utm_source=dzen&view=map&loc=korna/);

  await guide(page).getByRole('link', { name: 'Загрузить рукопись из Word' }).click();
  await expect(page).toHaveURL(/\/import-docx$/);
  await page.goBack();
  await expect(guide(page)).toContainText('3 из 3');
  expect(outside).toEqual([]);
});

test('the guide closes for good and reopens by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo');
  await guide(page).getByRole('button', { name: 'Скрыть подсказки' }).press('Enter');
  const reopen = page.getByRole('button', { name: 'Что попробовать' });
  await expect(guide(page)).toBeHidden();
  await expect(reopen).toBeFocused();
  await page.reload();
  await expect(page.locator('.tiptap')).toBeVisible();
  await expect(guide(page)).toBeHidden();
  await reopen.press('Enter');
  await expect(guide(page).locator(':focus')).toHaveCount(1);
  // С клавиатуры на имя в тексте не нажать: шаг подводит к герою в панели.
  await guide(page).getByRole('button', { name: 'Нажмите на имя Иней Ворон' }).press('Enter');
  await expect(page.locator('[data-member-id]:focus')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(guide(page)).toContainText('1 из 3');
});

test('phone: the editor says that nothing is saved, the keyboard step opens the hero', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/demo');
  const note = page.locator('.status').getByText('Демо не сохраняется');
  await expect(note).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.status').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // Списка героев рядом с текстом на телефоне нет: шаг открывает само досье.
  await guide(page).getByRole('button', { name: 'Нажмите на имя Иней Ворон' }).press('Enter');
  await expect(page).toHaveURL(/view=characters&char=iney/);
  await expect(guide(page)).toContainText('1 из 3');
});

test('phone: every section is one tap away and Back returns to the text', async ({ page }) => {
  await phone(page);
  await page.goto('/demo');
  const nav = page.getByRole('navigation', { name: 'Разделы демо' });
  for (const [name, view] of [['Герои', 'characters'], ['Карта', 'map'], ['Хронология', 'timeline'], ['Энциклопедия', 'encyclopedia'], ['Структура', 'structure']]) {
    await nav.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`view=${view}`));
    await expect(nav.locator('[aria-current="page"]')).toHaveText(new RegExp(name));
    await expect(page.locator('.demo-shell main')).toBeVisible(LOADING);
    await noOverflow(page);
  }
  for (let i = 0; i < 5; i++) await page.goBack();
  await expect(page.locator('.tiptap')).toBeVisible();
  await expect(page).toHaveURL(/\/demo$/);
});

for (const [link, text] of [
  ['chapter=6', 'Снег и колокол'],
  ['view=characters&char=leto', 'Лето Маркис'],
  ['view=characters&char=iney&tab=relationships', 'Отношения'],
  ['view=characters&char=iney&tab=relationships&pair=leto&at=6', 'Единственный свидетель'],
  ['view=map&loc=korna', 'Корна'],
  ['view=timeline', 'Хронология'],
  ['view=encyclopedia&article=kolokolnyy-yazyk', 'Колокольный язык'],
  ['view=structure', 'Доска глав'],
] as const) {
  test(`a link from a post opens its section and survives reload: ${link}`, async ({ page }) => {
    await phone(page);
    await page.goto(`/demo?${link}&utm_source=vk`);
    const shown = page.locator('.demo-shell').getByText(text).filter({ visible: true }).first();
    await expect(shown).toBeVisible(LOADING);
    await expect(guide(page)).toBeHidden();
    await page.reload();
    await expect(shown).toBeVisible(LOADING);
    await noOverflow(page);
  });
}

test('the board reorders by keyboard and goes back to its first state', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/demo?view=structure');
  const titles = () => page.locator('.corkboard-grid > *').allTextContents();
  await expect(page.locator('.corkboard-grid')).toBeVisible(LOADING);
  const before = await titles();
  const handle = page.locator('.cork-card__drag').first();
  await handle.focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  await page.keyboard.press('Space');
  const reset = page.getByRole('button', { name: 'Вернуть исходный вид' });
  await expect(reset).toBeVisible();
  expect(await titles()).not.toEqual(before);
  // Первая глава книги открывается, хотя на доске она уже не первая.
  await page.locator('.demo-shell nav').getByText('Город, которого нет').first().click();
  await expect(page.locator('.tiptap')).toContainText('Корн');
  await expect(page.getByRole('textbox', { name: 'Название главы' }).or(page.locator('h1')).first()).toContainText('Город, которого нет');
  await page.goBack();
  await reset.click();
  await expect(reset).toBeHidden();
  expect(await titles()).toEqual(before);
});

test('the cookie banner covers neither the guide nor the text start', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('cookie_consent_v1'));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/demo');
  const banner = page.locator('.cookie-banner');
  await expect(banner).toBeVisible();
  const top = (await banner.boundingBox())!.y;
  for (const el of [guide(page), page.locator('.demo-nav')]) {
    const box = (await el.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(top);
  }
  await noOverflow(page);
});
