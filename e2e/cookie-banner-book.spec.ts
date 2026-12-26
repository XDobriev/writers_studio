import { test, expect, type Page } from '@playwright/test';

// Пока на баннер о куки не ответили, экраны книги ужимаются на его высоту: иначе на телефоне он закрывал
// «Следующую главу», и прокрутить дальше было некуда. Сервер подменён: ни аккаунт, ни боевая база не нужны.
const BOOK = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const chapterId = (n: number) => `33333333-3333-4333-8333-33333333333${n}`;
const AT = '2026-12-20T10:00:00+00:00';
const stamps = { created_at: AT, updated_at: AT };
const tables: Record<string, Record<string, unknown>[]> = {
  books: [{ id: BOOK, user_id: USER, title: 'Проверка', author: '', genres: [], daily_goal: 500, goal: 80000, words: 800, imported_words: 0, ...stamps }],
  chapters: [1, 2].map((n) => ({
    id: chapterId(n), book_id: BOOK, user_id: USER, title: `Глава ${n}`, position: n - 1, synopsis: '', words: 400, status: 'draft', ...stamps,
    content: Array.from({ length: 30 }, (_, i) => `<p>Глава ${n}, абзац ${i + 1}. Дорога шла вдоль реки до самого вечера.</p>`).join(''),
  })),
  profiles: [{ user_id: USER, plan: 'pro', onboarded_at: AT, user_dictionary: [], grandfathered: true, billing_attempts: 0, display_name: 'Тест', checklist_dismissed_at: AT }],
};

async function openWithFakeServer(page: Page) {
  const url = process.env.VITE_SUPABASE_URL;
  test.skip(!url, 'VITE_SUPABASE_URL не задан — приложение не знает, где искать сессию.');
  const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'test@example.invalid', app_metadata: {}, user_metadata: {}, created_at: AT };
  const expires_at = Math.floor(Date.now() / 1000) + 36_000;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const access_token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: USER, exp: expires_at, role: 'authenticated' })}.c2ln`;
  const session = { access_token, refresh_token: 'fake', token_type: 'bearer', expires_in: 36_000, expires_at, user };

  await page.routeWebSocket(/\/realtime\/v1\//, () => {});
  await page.route('**/*', async (route) => {
    const request = route.request();
    const { pathname, searchParams, hostname } = new URL(request.url());
    const service = pathname.match(/\/(rest|auth|storage|functions)\/v1\/(.*)$/);
    if (!service) return hostname === '127.0.0.1' ? route.continue() : route.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers, json: body });
    if (service[1] === 'auth') return json(service[2] === 'user' ? user : session);
    if (service[2].startsWith('rpc/')) return json(service[2] === 'rpc/book_owner_is_paid' ? true : []);
    // Фильтр `like` ищет копии соавтора — их в книге нет.
    if ([...searchParams.values()].some((v) => v.startsWith('like.'))) return json([]);
    const id = searchParams.get('id');
    const rows = (tables[service[2]] ?? []).filter((row) => !id || id.includes(String(row.id)));
    if (!(request.headers().accept ?? '').includes('pgrst.object')) return json(rows);
    return rows[0] ? json(rows[0]) : json({ code: 'PGRST116', message: 'no rows', details: 'The result contains 0 rows' }, 406);
  });
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [`sb-${new URL(url!).hostname.split('.')[0]}-auth-token`, JSON.stringify(session)],
  );
}

const SECTIONS = ['', '/outline', '/corkboard', '/characters', '/encyclopedia', '/timeline', '/map', '/notes'];

for (const [name, viewport] of [['телефон', { width: 390, height: 664 }], ['компьютер', { width: 1292, height: 732 }]] as const) {
  test.describe(`Баннер о куки на экранах книги: ${name}`, () => {
    test.use({ viewport, serviceWorkers: 'block' });
    test.beforeEach(({ page }) => openWithFakeServer(page));

    test('«Следующая глава» в конце листа нажимается, пока баннер открыт', async ({ page }) => {
      await page.goto(`/books/${BOOK}/editor?chapter=${chapterId(1)}`);
      await expect(page.getByText('Глава 1, абзац 30.')).toBeAttached();
      await expect(page.locator('.cookie-banner')).toBeVisible();
      await page.locator('.sheet-wrap').evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
      await page.locator('.sheet-next').click({ timeout: 5_000 });
      await expect(page.getByText('Глава 2, абзац 1.')).toBeVisible();

      // Ответили — экран снова во всю высоту.
      await page.getByRole('button', { name: 'Отклонить' }).click();
      await expect.poll(() => page.locator('.sheet-wrap').evaluate((el) => el.closest('.as')!.getBoundingClientRect().bottom)).toBe(viewport.height);
    });

    test('разделы книги заканчиваются над баннером', async ({ page }) => {
      for (const section of SECTIONS) {
        await page.goto(`/books/${BOOK}${section}`);
        await expect(page.locator('.as-app main').first(), section).toBeVisible();
        await expect.poll(async () => {
          const banner = await page.locator('.cookie-banner').boundingBox();
          const screen = await page.locator('.as-app').boundingBox();
          return banner && screen ? Math.round(screen.y + screen.height - banner.y) : null;
        }, { message: `раздел «${section || 'обзор'}»` }).toBeLessThanOrEqual(0);
      }
    });
  });
}
