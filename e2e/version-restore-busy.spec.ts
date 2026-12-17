import { test, expect, loginAndGetBookHref } from './fixtures';
import { chapterContent, createChapterWithText, serverClient } from './chapters';

// B-48: пока версия записывается в главу, окно версии не закрывается — иначе редактор
// за ним получил бы ввод, который потом перетёрся бы восстановленным текстом.
test('окно версии не закрывается, пока версия восстанавливается', async ({ page }) => {
  const stamp = Date.now();
  const bookHref = await loginAndGetBookHref(page);
  const sb = await serverClient();
  const chapterId = await createChapterWithText(page, sb, bookHref, `E2E версия busy ${stamp}`, 'Текущий текст');

  const { data: session } = await sb.auth.getSession();
  const userId = session.session!.user.id;
  const label = `e2e-busy-${stamp}`;
  const { error } = await sb.from('chapter_versions').insert({
    chapter_id: chapterId,
    user_id: userId,
    content: '<p>Прежний текст</p>',
    word_count: 2,
    trigger: 'manual',
    label,
  });
  expect(error).toBeNull();

  await page.reload();
  const versionsTab = page.locator('#rp-tab-versions');
  const rightToggle = page.getByRole('button', { name: 'Заметки и версии' });
  await expect(versionsTab.or(rightToggle)).toBeVisible({ timeout: 20_000 });
  if (await rightToggle.isVisible()) await rightToggle.click();
  await versionsTab.click();
  await page.getByRole('button', { name: `Открыть версию: ${label}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Версия главы' });

  // Запись главы идёт медленно: окно успеваем «потрогать», пока она в полёте.
  let patched = false;
  await page.route(`**/rest/v1/chapters?*id=eq.${chapterId}*`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    await new Promise((r) => setTimeout(r, 3_000));
    patched = true;
    await route.continue();
  });

  await dialog.getByRole('button', { name: 'Восстановить' }).click();
  await page.getByRole('alertdialog').getByRole('button').last().click();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeDisabled();
  expect(patched).toBe(false);

  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toBe('<p>Прежний текст</p>');
});
