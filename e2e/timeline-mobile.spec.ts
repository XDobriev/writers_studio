import { test, expect, loginAndGetBookHref } from './fixtures';

// Хронология на телефоне: компактный список только для чтения, правка — в панели (D-7).
test.use({ viewport: { width: 390, height: 844 } });

// Баннер согласия на узком экране перекрывает низ списка и ловит тапы.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cookie_consent_v1', 'rejected'));
});

test('timeline на телефоне: новое событие открывается в панели, список компактный', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);
  await page.goto(bookHref + '/timeline');

  const addBtn = page.getByRole('button', { name: 'Событие', exact: true });
  await expect(addBtn).toBeVisible({ timeout: 15_000 });
  const cardsBefore = await page.locator('button.tl-summary').count();

  // В списке на телефоне нет полей ввода.
  await expect(page.getByRole('textbox', { name: 'Название события', exact: true })).toHaveCount(0);

  await addBtn.click();
  const panel = page.getByRole('dialog', { name: 'Детали события' });
  await expect(panel).toBeVisible({ timeout: 10_000 });

  // Фокус сразу в названии нового события.
  const title = panel.getByRole('textbox', { name: 'Название события', exact: true });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute('placeholder', 'Событие');

  const name = `Мобильное событие ${Date.now()}`;
  await title.fill(name);
  await panel.getByRole('button', { name: 'Закрыть панель' }).click();
  await expect(panel).toHaveCount(0);

  // Карточка в списке — компактная, тап открывает панель с тем же названием.
  const card = page.locator('button.tl-summary', { hasText: name });
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('button.tl-summary')).toHaveCount(cardsBefore + 1);
  await card.click();
  await expect(panel.getByRole('textbox', { name: 'Название события', exact: true })).toHaveValue(name);
});

test('timeline на телефоне: пустое событие уходит при закрытии панели', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);
  await page.goto(bookHref + '/timeline');

  const addBtn = page.getByRole('button', { name: 'Событие', exact: true });
  await expect(addBtn).toBeVisible({ timeout: 15_000 });
  const cardsBefore = await page.locator('button.tl-summary').count();

  await addBtn.click();
  const panel = page.getByRole('dialog', { name: 'Детали события' });
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: 'Закрыть панель' }).click();
  await expect(panel).toHaveCount(0);

  await expect(page.locator('button.tl-summary')).toHaveCount(cardsBefore, { timeout: 10_000 });
});

test('timeline на телефоне: закрытие панели и удаление не меньше 44 px', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);
  await page.goto(bookHref + '/timeline');

  await page.locator('button.tl-summary').first().click({ timeout: 20_000 });
  const panel = page.getByRole('dialog', { name: 'Детали события' });
  for (const name of ['Закрыть панель', 'Удалить событие']) {
    const box = await panel.getByRole('button', { name }).boundingBox();
    expect(box?.width, `${name}: ширина`).toBeGreaterThanOrEqual(44);
    expect(box?.height, `${name}: высота`).toBeGreaterThanOrEqual(44);
  }
});
