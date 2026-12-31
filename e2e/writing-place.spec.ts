import { test, expect, type Page } from '@playwright/test';
import { BOOK_ID, CHAPTER_ID, sampleBook, useFakeSupabase, type Tables } from './fakeSupabase';

// F-32: книга открывается на том месте, где автор остановился. jsdom не прокручивает, поэтому здесь.
// Сервер подменён: в боевую базу тест не ходит.

const text = (page: Page) => page.locator('.ProseMirror[contenteditable="true"]').first();
const sheetTop = (page: Page) => page.locator('.sheet-wrap').evaluate((el) => el.scrollTop);
const PARAGRAPH = 'Дэн шёл вдоль реки и считал шаги, пока туман не закрыл переправу и дальний берег.';
const LONG = Array.from({ length: 120 }, (_, i) => `<p>${i + 1}. ${PARAGRAPH}</p>`).join('');
const line = (page: Page, n: number) => text(page).locator('p').nth(n - 1);

let tables: Tables;
test.use({ serviceWorkers: 'block' });
test.setTimeout(45_000);
test.beforeEach(async ({ context, baseURL }) => {
  tables = sampleBook();
  tables.chapters[0].content = LONG;
  await useFakeSupabase(context, baseURL!, tables);
});

async function open(page: Page, path = `editor?chapter=${CHAPTER_ID}`) {
  await page.goto(`/books/${BOOK_ID}/${path}`);
  await expect(text(page)).toContainText('1. Дэн', { timeout: 30_000 });
}
/** Дописывает фразу в конец абзаца и ждёт сохранения на сервере. */
async function writeAt(page: Page, n: number, words: string) {
  await line(page, n).click();
  await page.keyboard.press('End');
  await page.keyboard.type(words);
  await expect.poll(() => String(tables.chapters[0].content)).toContain(words);
}

test('после перезагрузки та же фраза на экране, и можно сразу писать дальше', async ({ page }) => {
  await open(page);
  await writeAt(page, 80, ' Тут стоп.');
  await page.reload();
  await expect(line(page, 80)).toBeInViewport({ timeout: 30_000 });
  await expect(text(page)).toBeFocused();
  await page.keyboard.type(' Дальше.');
  await expect(line(page, 80)).toContainText('Тут стоп. Дальше.');
});

test('обзор книги → «Продолжить писать» и возврат из хронологии', async ({ page }) => {
  await open(page);
  await writeAt(page, 80, ' Тут стоп.');
  // Смена статуса второй главы делает её самой свежей на сервере.
  Object.assign(tables.chapters[1], { status: 'done', updated_at: '2026-12-31T10:00:00.000Z' });

  await page.goto(`/books/${BOOK_ID}`);
  await page.getByRole('link', { name: 'Продолжить писать' }).click();
  await expect(line(page, 80)).toBeInViewport({ timeout: 30_000 });

  await page.goto(`/books/${BOOK_ID}/timeline`);
  await page.goBack();
  await expect(line(page, 80)).toBeInViewport({ timeout: 30_000 });
});

test('другая глава и возвращение к первой внутри редактора — с начала', async ({ page }) => {
  await open(page);
  await writeAt(page, 80, ' Тут стоп.');
  const chapter = (title: string) => page.getByRole('navigation', { name: 'Главы книги' }).getByText(title, { exact: true });
  await chapter('Глава 2').click();
  await expect(text(page)).toContainText('Вторая глава.');
  await chapter('Глава 1').click();
  await expect(text(page)).toContainText('1. Дэн');
  await expect.poll(() => sheetTop(page)).toBe(0);
});

test('переход из поиска важнее запомненного места', async ({ page, browserName }) => {
  tables.chapters[0].content = LONG.replace('20. Дэн', '20. Маяк');
  await open(page);
  await writeAt(page, 80, ' Тут стоп.');
  await page.goto(`/books/${BOOK_ID}/outline`);
  await expect(page.getByText('Глава 2').first()).toBeVisible({ timeout: 30_000 });
  // Вне редактора обычное Ctrl+F — поиск браузера. WebKit представляется Safari на Mac, там нужен ⌘.
  await page.keyboard.press(`${browserName === 'webkit' ? 'Meta' : 'Control'}+Shift+KeyF`);
  await page.getByRole('dialog').locator('input').first().fill('Маяк', { timeout: 10_000 });
  await page.getByRole('dialog').getByRole('button', { name: /Маяк/ }).first().click({ timeout: 10_000 });
  await expect(line(page, 20)).toBeInViewport({ timeout: 30_000 });
  await expect(line(page, 80)).not.toBeInViewport();
  // Набранное следом не должно попасть в рукопись.
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.waitForTimeout(300);
  await expect(text(page)).not.toBeFocused();
});

// В Firefox редактор, получая фокус, возвращал прежний курсор поверх щелчка: текст уходил в другой абзац,
// и запоминалось чужое место.
test('первый щелчок и щелчок после поля ставят курсор туда, куда щёлкнули', async ({ page }) => {
  await open(page);
  const title = page.getByRole('textbox', { name: 'Название главы' });
  await line(page, 2).click();
  await page.keyboard.type('Ъ');
  await expect(line(page, 2)).toContainText('Ъ', { timeout: 5_000 });

  await title.click();
  await line(page, 5).click();
  await page.keyboard.type('Ы');
  await expect(line(page, 5)).toContainText('Ы', { timeout: 5_000 });

  // Выделение мышью с первого же нажатия.
  await title.click();
  const box = (await line(page, 3).boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 14, { steps: 4 });
  await page.mouse.move(box.x + 120, box.y + 14, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString() ?? ''), { timeout: 5_000 }).toMatch(/^3\. Дэн/);
});

test.describe('телефон', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('лист прокручен к месту, клавиатура не открывается', async ({ page }) => {
    await open(page);
    await writeAt(page, 80, ' Тут стоп.');
    await page.reload();
    await expect(line(page, 80)).toBeInViewport({ timeout: 30_000 });
    await expect(text(page)).not.toBeFocused();
  });
});
