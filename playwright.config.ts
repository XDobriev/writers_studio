import fs from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Локально переменные лежат в .env / .env.local — подхватываем их сами (окружение важнее).
// Без этого `npx playwright test` молча давал «7 skipped», что легко принять за зелёный прогон.
// .env.local читается первым: уже заданное не перезаписывается, а приоритет должен быть как у Vite
// (иначе dev-сервер получал VITE_SUPABASE_URL из .env вместо локального из .env.local).
for (const file of ['.env.local', '.env']) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(\w+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}
if (process.env.CI && (!process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD)) {
  throw new Error('E2E_TEST_EMAIL / E2E_TEST_PASSWORD не заданы — в CI тесты не должны пропускаться молча.');
}

// Критический путь автора, который обязан работать в каждом движке: вход, ввод и автосохранение,
// перезагрузка (локальное хранилище), смена глав, офлайн и очередь, выгрузка. Остальные спеки
// (вёрстка лендинга, мобильные эмуляции, карта) идут только в Chromium: в них нет движко-зависимого кода,
// а каждый прогон ходит в боевой Supabase одним аккаунтом и ставится в общую очередь (T-40).
// cursor-focus и writing-place — исключение: сервер подменён (e2e/fakeSupabase.ts), а курсор и прокрутку
// каждый движок возвращает по-своему (T-48, F-32).
const CRITICAL_PATH = [
  /golden-path\.spec/,
  /offline-sync\.spec/,
  /export\.spec/,
  /sidebar-chapter-actions\.spec/,
  /books\.spec/,
  /cursor-focus\.spec/,
  /writing-place\.spec/,
];

/**
 * Playwright config — golden-path E2E тесты против dev-сервера.
 *
 * Переменные окружения (локально — .env / .env.local, в CI — GitHub Secrets):
 *   VITE_SUPABASE_URL      — URL проекта Supabase
 *   VITE_SUPABASE_ANON_KEY — anon-ключ
 *   E2E_TEST_EMAIL         — почта тест-пользователя
 *   E2E_TEST_PASSWORD      — пароль тест-пользователя
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,        // холодный старт + 2 навигации + 4s autosave + reload
  fullyParallel: false,   // тесты серийно — один браузер, без гонок
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // Репозиторий публичный: в CI без HTML-отчёта, трассировки и видео, причину падения пишем в журнал.
  reporter: process.env.CI ? 'github' : 'list',

  use: {
    baseURL: 'http://127.0.0.1:5273',
    trace: process.env.CI ? 'off' : 'on-first-retry',
    screenshot: 'only-on-failure',
    video: process.env.CI ? 'off' : 'on-first-retry',
  },

  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testMatch: CRITICAL_PATH, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testMatch: CRITICAL_PATH, use: { ...devices['Desktop Safari'] } },
  ],

  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:5273',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
