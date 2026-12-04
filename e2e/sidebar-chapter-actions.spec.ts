import { test, expect, loginAndGetBookHref } from './fixtures';
import type { Page } from '@playwright/test';

async function createNamedTempChapter(page: Page, bookHref: string, title: string): Promise<void> {
  await page.goto(bookHref + '/outline');
  const newChapterBtn = page.getByRole('button', { name: 'Новая глава' }).first();
  await expect(newChapterBtn).toBeVisible({ timeout: 15_000 });
  await newChapterBtn.click();
  await expect(page).toHaveURL(/\/editor\?chapter=/, { timeout: 15_000 });

  const cookieBtn = page.getByRole('button', { name: 'Принять' });
  await cookieBtn.click({ timeout: 2_000 }).catch(() => {});

  const titleInput = page.locator('textarea.sheet-title').first();
  await expect(titleInput).toBeVisible({ timeout: 15_000 });
  await titleInput.fill(title);

  // Дождаться автосохранения заголовка на сервер
  await page.waitForTimeout(2_000);
}

test.describe('Удаление и меню статуса главы в сайдбаре (Dashboard, Notes, Mobile)', () => {
  test('Dashboard (desktop): смена статуса и удаление главы через кружок статуса сохраняются после reload', async ({ page }) => {
    const uniqueTitle = `E2E-Dash-${Date.now()}`;
    const bookHref = await loginAndGetBookHref(page);
    await createNamedTempChapter(page, bookHref, uniqueTitle);

    await page.goto(bookHref);
    const sidebar = page.locator('aside.sb');
    await expect(sidebar).toBeVisible({ timeout: 15_000 });

    const chapterRow = sidebar.locator('.sb-list > div', { hasText: uniqueTitle });
    await expect(chapterRow).toBeVisible({ timeout: 15_000 });

    // 1. Смена статуса на «В работе»
    const statusBtn = chapterRow.locator('button[aria-label^="Статус главы"]');
    await statusBtn.click();
    const menu = sidebar.locator('div[role="menu"]');
    await expect(menu).toBeVisible({ timeout: 5_000 });
    await menu.getByRole('button', { name: /В работе/ }).click();
    await expect(statusBtn).toHaveAttribute('aria-label', 'Статус главы: В работе', { timeout: 5_000 });

    // Проверяем сохранение статуса после перезагрузки
    await page.waitForTimeout(1_000);
    await page.reload();
    const rowAfterReload = page.locator('aside.sb .sb-list > div', { hasText: uniqueTitle });
    await expect(rowAfterReload).toBeVisible({ timeout: 15_000 });
    const statusBtnAfterReload = rowAfterReload.locator('button[aria-label^="Статус главы"]');
    await expect(statusBtnAfterReload).toHaveAttribute('aria-label', 'Статус главы: В работе');

    // 2. Удаление главы через кружок статуса
    await statusBtnAfterReload.click();
    const deleteMenu = page.locator('aside.sb div[role="menu"]');
    await expect(deleteMenu).toBeVisible({ timeout: 5_000 });
    await deleteMenu.getByRole('button', { name: 'Удалить главу', exact: true }).click();
    await deleteMenu.getByRole('button', { name: 'Удалить', exact: true }).click();

    await expect(rowAfterReload).toHaveCount(0, { timeout: 10_000 });

    // Проверяем, что удаление реально дошло до БД и сохранилось после reload
    await page.waitForTimeout(1_000);
    await page.reload();
    await expect(page.locator('aside.sb')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('aside.sb .sb-list > div', { hasText: uniqueTitle })).toHaveCount(0);
  });

  test('Notes (desktop): удаление активной главы-фильтра сбрасывает фильтр и удаляет главу из БД', async ({ page }) => {
    const uniqueTitle = `E2E-Notes-${Date.now()}`;
    const bookHref = await loginAndGetBookHref(page);
    await createNamedTempChapter(page, bookHref, uniqueTitle);

    await page.goto(bookHref + '/notes');
    const sidebar = page.locator('aside.sb');
    await expect(sidebar).toBeVisible({ timeout: 15_000 });

    const chapterRow = sidebar.locator('.sb-list > div', { hasText: uniqueTitle });
    await expect(chapterRow).toBeVisible({ timeout: 15_000 });

    // Включаем фильтр заметок по созданной главе
    await chapterRow.locator('button.sb-item').click();
    const filterChip = page.locator('.collection-toolbar__chapter');
    await expect(filterChip).toContainText(uniqueTitle, { timeout: 5_000 });

    // Удаляем главу из сайдбара
    await chapterRow.locator('button[aria-label^="Статус главы"]').click();
    const menu = sidebar.locator('div[role="menu"]');
    await expect(menu).toBeVisible({ timeout: 5_000 });
    await menu.getByRole('button', { name: 'Удалить главу', exact: true }).click();
    await menu.getByRole('button', { name: 'Удалить', exact: true }).click();

    await expect(chapterRow).toHaveCount(0, { timeout: 10_000 });
    await expect(filterChip).toHaveCount(0, { timeout: 10_000 });

    await page.waitForTimeout(1_000);
    await page.reload();
    await expect(page.locator('aside.sb')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('aside.sb .sb-list > div', { hasText: uniqueTitle })).toHaveCount(0);
  });

  test('Dashboard (mobile 375x812): Escape закрывает только меню главы внутри drawer, затем удаление работает', async ({ page }) => {
    const uniqueTitle = `E2E-Mob-${Date.now()}`;
    const bookHref = await loginAndGetBookHref(page);
    await createNamedTempChapter(page, bookHref, uniqueTitle);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(bookHref);

    const navBtn = page.getByRole('button', { name: 'Навигация' });
    await expect(navBtn).toBeVisible({ timeout: 15_000 });
    await navBtn.click();

    const drawer = page.locator('[role="dialog"][aria-label="Навигация"]');
    await expect(drawer).toBeVisible({ timeout: 5_000 });

    const chapterRow = drawer.locator('.sb-list > div', { hasText: uniqueTitle });
    await expect(chapterRow).toBeVisible({ timeout: 15_000 });

    // Открываем меню и жмём Escape — drawer должен остаться открытым
    const statusBtn = chapterRow.locator('button[aria-label^="Статус главы"]');
    await statusBtn.click();
    await expect(drawer.locator('div[role="menu"]')).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press('Escape');
    await expect(drawer.locator('div[role="menu"]')).toHaveCount(0);
    await expect(drawer).toBeVisible();

    // Повторно открываем и удаляем главу
    await statusBtn.click();
    const menu = drawer.locator('div[role="menu"]');
    await expect(menu).toBeVisible({ timeout: 5_000 });
    await menu.getByRole('button', { name: 'Удалить главу', exact: true }).click();
    await menu.getByRole('button', { name: 'Удалить', exact: true }).click();

    await expect(chapterRow).toHaveCount(0, { timeout: 10_000 });

    await page.waitForTimeout(1_000);
    await page.reload();
    await page.getByRole('button', { name: 'Навигация' }).click();
    await expect(page.locator('[role="dialog"][aria-label="Навигация"] .sb-list > div', { hasText: uniqueTitle })).toHaveCount(0);
  });
});
