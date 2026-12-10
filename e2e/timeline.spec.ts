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

  const name = `Встреча в архиве ${Date.now()}`;
  await title.pressSequentially(name);
  await addBtn.click();

  await expect(titles).toHaveCount(inputsBefore + 2);
  await expect.poll(() => titles.evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value),
  )).toContain(name);
});

test('timeline: фокус в названии новой карточки в ленте и при активном фильтре', async ({ page }) => {
  const bookHref = await loginAndGetBookHref(page);
  await page.goto(bookHref + '/timeline');

  const addEvent = page.locator('header').getByRole('button', { name: 'Событие', exact: true });
  const panel = page.getByRole('dialog', { name: 'Детали события' });
  const title = panel.getByRole('textbox', { name: 'Название события', exact: true });
  let releaseCreate!: () => void;
  const pausedCreate = new Promise<void>((resolve) => { releaseCreate = resolve; });
  const eventsEndpoint = /\/rest\/v1\/timeline_events(?:\?|$)/;
  await page.route(eventsEndpoint, async (route) => {
    if (route.request().method() === 'POST') await pausedCreate;
    await route.continue();
  });
  const pendingRequest = page.waitForRequest((request) =>
    request.method() === 'POST' && eventsEndpoint.test(request.url()),
  );
  try {
    await addEvent.click();
    await pendingRequest;
    await page.getByRole('button', { name: 'Лента', exact: true }).click();
  } finally {
    releaseCreate();
  }
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('');
  await panel.getByRole('button', { name: 'Сюжет', exact: true }).click();
  await panel.getByRole('button', { name: 'Закрыть панель' }).click();
  await expect(panel).toBeHidden();

  await page.getByRole('button', { name: 'Список', exact: true }).click();
  const world = page.getByRole('group', { name: 'Тип события' }).getByRole('button', { name: 'мир', exact: true });
  await world.click();
  await addEvent.click();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('');
  await expect(world).toHaveAttribute('aria-pressed', 'true');
});
