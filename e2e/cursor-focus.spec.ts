import { test, expect, type Page } from '@playwright/test';
import { BOOK_ID, CHAPTER_ID, sampleBook, useFakeSupabase, type Tables } from './fakeSupabase';

// T-48: автор пишет, нажимает мышью кнопку рядом с рукописью и пишет дальше, не щёлкая по тексту. Фокус каждый
// движок отдаёт по-своему: в Safari нажатая кнопка его не получает вовсе, и jsdom этого не показывает.
// Сервер подменён: в боевую базу тест не ходит.

let tables: Tables;
const text = (page: Page) => page.locator('.ProseMirror[contenteditable="true"]').first();

/** Продолжает набор с того места, где стоит курсор, и ждёт набранное в рукописи. */
async function keepWriting(page: Page, more: string) {
  await page.keyboard.type(more);
  await expect(text(page)).toContainText(more, { timeout: 5_000 });
}

test.use({ serviceWorkers: 'block' });
test.setTimeout(45_000);
test.beforeEach(async ({ page, context, baseURL }) => {
  tables = sampleBook();
  await useFakeSupabase(context, baseURL!, tables);
  await page.goto(`/books/${BOOK_ID}/editor?chapter=${CHAPTER_ID}`);
  await expect(text(page)).toContainText('Первая строка.', { timeout: 30_000 });
  await text(page).locator('p').first().click();
  await page.keyboard.press('End');
  await keepWriting(page, ' Дождь.');
});

test('заметка: форма забирает курсор и возвращает его в ту же фразу', async ({ page }) => {
  await page.getByRole('button', { name: 'Добавить заметку' }).first().click();
  const field = page.locator('.rp textarea');
  await expect(field).toBeFocused();
  await page.keyboard.type('Проверить переправу');
  await page.locator('.rp').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.mn-text')).toHaveText('Проверить переправу');
  await keepWriting(page, ' Гром.');
  await expect(text(page).locator('p').first()).toHaveText('Первая строка. Дождь. Гром.');
  expect(tables.notes).toHaveLength(1);
});

test('вкладки панели и версия главы: курсор остаётся в тексте', async ({ page }) => {
  await page.getByRole('tab', { name: 'Версии' }).click();
  await keepWriting(page, ' Гром.');
  await page.getByRole('button', { name: 'Сохранить текущую версию' }).click();
  await expect(page.getByRole('textbox', { name: 'Название версии' })).toBeFocused();
  await page.keyboard.type('Перед грозой');
  await page.locator('.rp').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => tables.chapter_versions?.map((v) => v.label)).toContain('Перед грозой');
  await expect(page.getByRole('button', { name: 'Сохранить текущую версию' })).toBeVisible(); // форма закрылась
  await keepWriting(page, ' Град.');
  await page.getByRole('tab', { name: 'Заметки' }).click();
  await keepWriting(page, ' Снег.');
  await expect(text(page).locator('p').first()).toHaveText('Первая строка. Дождь. Гром. Град. Снег.');
});

test('цель дня: после Enter курсор снова в тексте', async ({ page }) => {
  await page.getByRole('button', { name: /^Дневная цель/ }).click();
  await expect(page.locator('.status__goal-input')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('700');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Дневная цель: 700/ })).toBeVisible();
  await keepWriting(page, ' Гром.');
  await expect(text(page).locator('p').first()).toHaveText('Первая строка. Дождь. Гром.');
});

test('громкость фонового звука: стрелки двигают курсор, а не ползунок', async ({ page }) => {
  await page.getByRole('button', { name: 'Фоновые звуки' }).click();
  const volume = page.getByRole('slider', { name: 'Громкость' });
  await volume.click({ position: { x: 10, y: 2 } });
  const level = await volume.inputValue();
  await expect(text(page)).toBeFocused();
  await page.waitForTimeout(100); // редактор ставит курсор на место через 20 мс после фокуса
  await page.keyboard.press('ArrowLeft');
  await keepWriting(page, '!');
  expect(await volume.inputValue()).toBe(level);
  await expect(text(page).locator('p').first()).toHaveText('Первая строка. Дождь!.');
});

for (const width of [1440, 1000]) {
  test(`Alt+N с уже начатой заметкой (${width}): буквы идут в неё, а не в рукопись`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const field = page.getByRole('textbox', { name: 'Текст заметки' });
    if (width < 1280) await expect(page.locator('.rp')).toBeHidden(); // панель уже переехала из ряда в шторку
    await text(page).focus();
    await page.keyboard.press('Alt+KeyN');
    await page.keyboard.type('Паром');
    await expect(field).toHaveValue('Паром');
    if (width < 1280) await page.keyboard.press('Escape'); // шторка закрылась, заметка недописана
    await text(page).locator('p').first().click();
    await page.keyboard.press('Alt+KeyN');
    await page.keyboard.type(' ночью');
    await expect(field).toHaveValue('Паром ночью');
    await expect(text(page).locator('p').first()).toHaveText('Первая строка. Дождь.');
  });
}
