import type { Locator, Page } from '@playwright/test';
import { test, expect, loginAndGetBookHref } from './fixtures';
import { chapterContent, createChapterWithText, serverClient } from './chapters';

const background = (el: Locator) => el.evaluate((node) => getComputedStyle(node).backgroundColor);

/** Заливка при наведении должна отличаться от панели диалога, иначе наведения не видно. */
async function expectVisibleHover(page: Page, button: Locator, dialog: Locator) {
  const panel = await background(dialog);
  await button.hover();
  await expect.poll(() => background(button)).not.toBe(panel);
  await expect.poll(() => background(button)).not.toBe('rgba(0, 0, 0, 0)');
  await page.mouse.move(0, 0);
}

test('восстановление версии не возвращает мягкие переносы в главу', async ({ page }) => {
  const stamp = Date.now();
  const bookHref = await loginAndGetBookHref(page);
  const sb = await serverClient();
  const chapterId = await createChapterWithText(page, sb, bookHref, `E2E версия ${stamp}`, 'Текущий текст');

  // Версия из времён утечки: U+00AD прямо в сохранённом HTML.
  const { data: user } = await sb.auth.getUser();
  const label = `e2e-shy-${stamp}`;
  const { error } = await sb.from('chapter_versions').insert({
    chapter_id: chapterId,
    user_id: user.user!.id,
    content: '<p>Пере­несённое сло­во</p>',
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
  await page.getByRole('dialog', { name: 'Версия главы' }).getByRole('button', { name: 'Восстановить' }).click();
  await page.getByRole('alertdialog').getByRole('button').last().click();

  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toBe('<p>Перенесённое слово</p>');
});

for (const theme of ['dark', 'light'] as const) {
  test(`плашки и наведение различимы в диалогах настроек и оплаты (${theme})`, async ({ page }, testInfo) => {
    // Тестовый аккаунт на Pro: окно оплаты показываем, подменив план только в ответе браузеру.
    await page.route('**/rest/v1/profiles?*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      const free = { plan: 'free', trial_ends_at: null, plan_expires_at: null };
      await route.fulfill({ response, json: Array.isArray(body) ? body.map((p) => ({ ...p, ...free })) : { ...body, ...free } });
    });

    const bookHref = await loginAndGetBookHref(page);
    await page.goto(bookHref + '/outline');
    await page.getByRole('button', { name: 'Принять' }).click({ timeout: 3_000 }).catch(() => {});
    await page.getByRole('button', { name: 'Аккаунт' }).click();
    await page.getByText('Настройки', { exact: true }).click();
    await page.evaluate((t) => {
      if (t === 'light') document.documentElement.setAttribute('data-theme', 'light');
      else document.documentElement.removeAttribute('data-theme');
    }, theme);

    const settings = page.locator('.dialog').first();
    await page.locator('#sm-tab-subscription').click();
    const upgrade = page.getByRole('button', { name: 'Перейти на Pro' });
    await expect(upgrade).toBeVisible({ timeout: 15_000 });
    const planCard = page.locator('#sm-panel-subscription > div').filter({ has: upgrade });
    expect(await background(planCard)).not.toBe(await background(settings));
    await expectVisibleHover(page, settings.getByRole('button', { name: /Закрыть/ }).first(), settings);
    await testInfo.attach(`settings-${theme}`, { body: await page.screenshot({ path: testInfo.outputPath('settings.png') }), contentType: 'image/png' });

    await upgrade.click();
    const payment = page.locator('.dialog').last();
    const later = payment.getByRole('button', { name: 'Позже' });
    await expect(later).toBeVisible();
    const price = payment.getByText('/ месяц', { exact: true }).or(payment.getByText('/ год', { exact: true })).locator('..');
    expect(await background(price)).not.toBe(await background(payment));
    await expectVisibleHover(page, later, payment);
    await page.screenshot({ path: testInfo.outputPath('payment.png') });
  });
}

test('окно черновика: поля видны, а выделение за краем окна его не закрывает', async ({ page }) => {
  const stamp = Date.now();
  const bookHref = await loginAndGetBookHref(page);
  const sb = await serverClient();
  await createChapterWithText(page, sb, bookHref, `E2E черновик ${stamp}`, 'Текст главы');

  // Уборка fixtures.ts не трогает черновики: запоминаем момент и удаляем свои сами.
  const since = new Date(Date.now() - 60_000).toISOString();
  const bookId = bookHref.split('/').pop()!;

  try {
    const draftActions = page.getByRole('button', { name: /^Действия с черновиком:/ });
    await expect(page.getByRole('button', { name: 'Новый черновик сцены' })).toBeVisible();
    await page.getByRole('button', { name: 'Новый черновик сцены' }).click();
    await draftActions.last().click();
    await page.getByText('Вставить в существующую главу…').click();
    const dialog = page.getByRole('dialog');
    const select = dialog.locator('.draft-scene-banner__select');
    await expect(select).toBeVisible();
    const [actual, expected] = await select.evaluate((node) => {
      const probe = document.createElement('div');
      probe.style.border = '1px solid var(--border-input)';
      node.parentElement!.appendChild(probe);
      const result = [getComputedStyle(node).borderTopColor, getComputedStyle(probe).borderTopColor];
      probe.remove();
      return result;
    });
    expect(actual).toBe(expected);

    const box = (await dialog.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    // Обычный клик по подложке по-прежнему закрывает.
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
  } finally {
    await sb.from('draft_scenes').delete().eq('book_id', bookId).gte('created_at', since);
  }
});

test('«Сессия завершена»: фокус не уходит на страницу под окном', async ({ page, context }) => {
  await loginAndGetBookHref(page);
  const other = await context.newPage();
  await other.goto('/books');
  // Выход только в этом браузере (scope: local) — как истёкшая сессия для первой вкладки.
  await other.evaluate(async () => {
    const modulePath = '/src/lib/supabase.ts';
    const { supabase } = await import(/* @vite-ignore */ modulePath);
    await supabase.auth.signOut({ scope: 'local' });
  });

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  const button = dialog.getByRole('button', { name: 'Войти снова' });
  await expect(button).toBeFocused();
  for (const key of ['Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expect(button).toBeFocused();
  }
  await page.mouse.click(5, 5);
  await expect(button).toBeFocused();
});
