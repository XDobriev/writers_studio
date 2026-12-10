import { test, expect, loginAndGetBookHref } from './fixtures';

test('timeline: добавить событие', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);

  await page.goto(bookHref + '/timeline');

  // Кнопка в тулбаре видна всегда — не зависит от ResizeObserver / containerWidth
  const addBtn = page.getByRole('button', { name: 'Событие', exact: true });
  await expect(addBtn).toBeVisible({ timeout: 15_000 });

  const titles = page.getByRole('textbox', { name: 'Название события', exact: true });
  const inputsBefore = await titles.count();
  await addBtn.click();

  await expect(titles).toHaveCount(inputsBefore + 1, { timeout: 10_000 });
  const title = titles.and(page.locator(':focus'));
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute('placeholder', 'Событие');

  const name = 'Встреча в архиве';
  await title.pressSequentially(name);
  await expect(title).toHaveValue(name);
});
