import { test, expect, type Page } from '@playwright/test';
import { BOOK_ID, CHAPTER_ID, sampleBook, useFakeSupabase } from './fakeSupabase';

// F-33: событие хронологии находится обычным поиском по книге и открывается само.
// Сервер подменён: в боевую базу тест не ходит.

const event = (n: number, title: string, description = '') => ({
  id: `00000000-0000-4000-8000-00000000e00${n}`, book_id: BOOK_ID, user_id: '00000000-0000-4000-8000-000000000001',
  title, description, era: '', type: 'plot', chapter_id: null, character_ids: [], location_id: null, position: n,
  created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z',
});

test.use({ serviceWorkers: 'block' });
test.setTimeout(60_000);
test.beforeEach(async ({ context, baseURL }) => {
  const tables = sampleBook();
  tables.timeline_events = [event(1, 'Пожар'), event(2, 'Шторм', 'Сорвало паром с переправы.'), event(3, 'Письмо')];
  await useFakeSupabase(context, baseURL!, tables);
});

const search = (page: Page) => page.getByRole('dialog', { name: 'Поиск по книге' });
const details = (page: Page) => page.getByRole('dialog', { name: 'Детали события' });
const editor = (page: Page) => page.locator('.ProseMirror[contenteditable="true"]').first();

async function find(page: Page, word: string) {
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform) || /Macintosh/.test(navigator.userAgent));
  await page.keyboard.press(mac ? 'Meta+Shift+F' : 'Control+Shift+F');
  await search(page).getByRole('textbox', { name: 'Что искать в книге' }).fill(word);
  await search(page).getByRole('button', { name: new RegExp(word) }).click();
}
async function expectOpened(page: Page, title: string) {
  await expect(details(page).getByRole('textbox', { name: 'Название события' })).toHaveValue(title);
  await expect(search(page)).toBeHidden();
  // Закрывшееся окно поиска не должно забрать фокус обратно под панель.
  await expect.poll(() => details(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
}

for (const width of [1440, 390]) {
  test(`из редактора: слово есть только в событии (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/books/${BOOK_ID}/editor?chapter=${CHAPTER_ID}`);
    await expect(editor(page)).toContainText('Первая строка', { timeout: 30_000 });
    await find(page, 'паром');
    await expectOpened(page, 'Шторм');
    await page.goBack();
    await expect(editor(page)).toContainText('Первая строка');
  });

  test(`из самой хронологии: одно событие, другое и снова то же (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/books/${BOOK_ID}/timeline`);
    await expect(page.getByRole('button', { name: 'Событие', exact: true })).toBeVisible({ timeout: 30_000 });
    for (const [word, title] of [['паром', 'Шторм'], ['Письмо', 'Письмо'], ['Письмо', 'Письмо']]) {
      await find(page, word);
      await expectOpened(page, title);
      await page.keyboard.press('Escape');
      await expect(details(page)).toBeHidden();
    }
  });
}

test('без сети: из редактора и из хронологии', async ({ page, context }) => {
  await page.goto(`/books/${BOOK_ID}/timeline`);
  await expect(page.getByRole('button', { name: 'Событие', exact: true })).toBeVisible({ timeout: 30_000 });
  await find(page, 'Пожар'); // окно поиска уже загружено
  await expectOpened(page, 'Пожар');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Манускрипт' }).click();
  await expect(editor(page)).toContainText('Первая строка', { timeout: 30_000 });

  await context.setOffline(true);
  await find(page, 'паром');
  await expectOpened(page, 'Шторм');
  await page.keyboard.press('Escape');
  await find(page, 'Письмо');
  await expectOpened(page, 'Письмо');
});
