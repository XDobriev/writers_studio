import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';
import { expect } from './fixtures';

// Тесты не полагаются на содержимое фикстурной книги: главы с текстом, которые им
// нужны, создают сами (уборка в fixtures.ts удалит их после теста). Книга живёт
// в общей базе, и если её главы пропадут, тесты не должны из-за этого краснеть.

/** Клиент Supabase под e2e-пользователем — проверять, что дошло до сервера. */
export async function serverClient(): Promise<SupabaseClient> {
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

/** Создаёт главу через «Новая глава», задаёт название и возвращает её id; страница остаётся в редакторе. */
export async function openNewChapter(page: Page, bookHref: string, title: string): Promise<string> {
  await page.goto(bookHref + '/outline');
  const newChapterBtn = page.getByRole('button', { name: 'Новая глава' }).first();
  await expect(newChapterBtn).toBeVisible({ timeout: 15_000 });
  const sb = await serverClient();
  const { data: existing, error } = await sb.from('chapters').select('id').eq('book_id', bookHref.split('/').pop()!);
  if (error) throw error;
  await newChapterBtn.click();
  await expect(page).toHaveURL(/\/editor\?chapter=/, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Принять' }).click({ timeout: 2_000 }).catch(() => {});
  // Если редактор открыл уже существующую главу, дальше нельзя: тест затёр бы её текст.
  const chapterId = new URL(page.url()).searchParams.get('chapter')!;
  expect(existing.map((c) => c.id)).not.toContain(chapterId);
  const titleInput = page.locator('textarea.sheet-title').first();
  await expect(titleInput).toBeVisible({ timeout: 15_000 });
  await titleInput.fill(title);
  await page.waitForTimeout(2_500);
  expect(new URL(page.url()).searchParams.get('chapter')).toBe(chapterId);
  return chapterId;
}

/** Заменяет текст в открытом редакторе. */
export async function typeInEditor(page: Page, text: string): Promise<void> {
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(text);
}

export async function chapterContent(sb: SupabaseClient, id: string): Promise<string | null> {
  const { data } = await sb.from('chapters').select('content').eq('id', id).maybeSingle();
  return (data as { content: string } | null)?.content ?? null;
}

/** Создаёт главу с текстом и ждёт, пока текст сохранится на сервере. */
export async function createChapterWithText(
  page: Page, sb: SupabaseClient, bookHref: string, title: string, text: string,
): Promise<string> {
  const chapterId = await openNewChapter(page, bookHref, title);
  await typeInEditor(page, text);
  await expect.poll(() => chapterContent(sb, chapterId), { timeout: 30_000 }).toContain(text);
  return chapterId;
}
