import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Browser, Page } from '@playwright/test';
import { test, expect, loginAndGetBookHref } from './fixtures';

/**
 * Офлайн-режим: правки без сети попадают в outbox и доходят до сервера после
 * восстановления связи. Проверка — прямым запросом к БД под тем же пользователем,
 * а не перезагрузкой страницы (та показала бы локальный черновик).
 */

async function serverClient(): Promise<SupabaseClient> {
  const sb = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { error } = await sb.auth.signInWithPassword({
    email: process.env.E2E_TEST_EMAIL!,
    password: process.env.E2E_TEST_PASSWORD!,
  });
  if (error) throw error;
  return sb;
}

async function openNewChapter(page: Page, bookHref: string, title: string): Promise<string> {
  await page.goto(bookHref + '/outline');
  const newChapterBtn = page.getByRole('button', { name: 'Новая глава' }).first();
  await expect(newChapterBtn).toBeVisible({ timeout: 15_000 });
  await newChapterBtn.click();
  await expect(page).toHaveURL(/\/editor\?chapter=/, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Принять' }).click({ timeout: 2_000 }).catch(() => {});
  const titleInput = page.locator('textarea.sheet-title').first();
  await expect(titleInput).toBeVisible({ timeout: 15_000 });
  await titleInput.fill(title);
  await page.waitForTimeout(2_500);
  return new URL(page.url()).searchParams.get('chapter')!;
}

async function typeInEditor(page: Page, text: string): Promise<void> {
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(text);
}

async function chapterContent(sb: SupabaseClient, id: string): Promise<string | null> {
  const { data } = await sb.from('chapters').select('content').eq('id', id).maybeSingle();
  return (data as { content: string } | null)?.content ?? null;
}

async function loggedInPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginAndGetBookHref(page);
  return page;
}

test('офлайн: правка главы уходит на сервер после восстановления сети', async ({ page, context }) => {
  const sb = await serverClient();
  const bookHref = await loginAndGetBookHref(page);
  const chapterId = await openNewChapter(page, bookHref, `E2E-Offline-${Date.now()}`);

  await context.setOffline(true);
  const stamp = `offline-${Date.now()}`;
  await typeInEditor(page, stamp);
  await page.waitForTimeout(4_000);
  expect(await chapterContent(sb, chapterId)).not.toContain(stamp);

  await context.setOffline(false);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(stamp);
});

test('офлайн: удаление главы из сайдбара доходит до сервера', async ({ page, context }) => {
  const sb = await serverClient();
  const title = `E2E-OfflineDel-${Date.now()}`;
  const bookHref = await loginAndGetBookHref(page);
  const chapterId = await openNewChapter(page, bookHref, title);

  await page.goto(bookHref);
  const row = page.locator('aside.sb .sb-list > div', { hasText: title });
  await expect(row).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await row.locator('button[aria-label^="Статус главы"]').click();
  const menu = page.locator('aside.sb div[role="menu"]');
  await menu.getByRole('button', { name: 'Удалить главу', exact: true }).click();
  await menu.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(row).toHaveCount(0, { timeout: 10_000 });

  const exists = async () => {
    const { data } = await sb.from('chapters').select('id').eq('id', chapterId).maybeSingle();
    return Boolean(data);
  };
  expect(await exists()).toBe(true);

  await context.setOffline(false);
  await expect.poll(exists, { timeout: 30_000 }).toBe(false);
});

test('Focus и Split: правка главы сохраняется на сервер', async ({ page }) => {
  const sb = await serverClient();
  const bookHref = await loginAndGetBookHref(page);
  const chapterId = await openNewChapter(page, bookHref, `E2E-Modes-${Date.now()}`);

  await page.goto(`${bookHref}/focus?chapter=${chapterId}`);
  const inFocus = `focus-${Date.now()}`;
  await typeInEditor(page, inFocus);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(inFocus);

  await page.goto(`${bookHref}/split?left=${chapterId}`);
  const inSplit = `split-${Date.now()}`;
  await typeInEditor(page, inSplit);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(inSplit);
});

test('офлайн: конфликт с другим окном — наш текст записан, их текст сохранён версией', async ({ page, context, browser }) => {
  const sb = await serverClient();
  const bookHref = await loginAndGetBookHref(page);
  const chapterId = await openNewChapter(page, bookHref, `E2E-Conflict-${Date.now()}`);
  const editorUrl = page.url();

  // Наше окно уходит в офлайн и правит главу.
  await context.setOffline(true);
  const ours = `ours-${Date.now()}`;
  await typeInEditor(page, ours);
  await page.waitForTimeout(3_000);

  // Другое окно (отдельная сессия) в это время сохраняет свой текст.
  const other = await loggedInPage(browser);
  await other.goto(editorUrl);
  const theirs = `theirs-${Date.now()}`;
  await typeInEditor(other, theirs);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(theirs);
  await other.context().close();

  // Сеть вернулась: побеждает наш текст, их текст лежит в именованной версии.
  await context.setOffline(false);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(ours);
  const { data: versions } = await sb.from('chapter_versions').select('label').eq('chapter_id', chapterId);
  expect((versions ?? []).some((v) => (v as { label: string | null }).label?.startsWith('Из другого окна'))).toBe(true);
});
