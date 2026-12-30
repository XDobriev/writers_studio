/**
 * Снимки настоящего редактора из /demo для первого экрана лендинга.
 *
 *   node scripts/capture-hero.mjs http://127.0.0.1:5273
 *
 * Пишет public/hero/*.webp и src/data/heroCapture.ts (положение имени героя и карточки).
 * Запускать после изменения вида редактора. Чужие запросы страницы блокируются.
 * Нужен ffmpeg в PATH: WebP без потерь у браузерного кодировщика в разы тяжелее.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const base = process.argv[2];
if (!base) throw new Error('Укажите адрес dev-сервера: node scripts/capture-hero.mjs http://127.0.0.1:5273');
const origin = new URL(base).origin;

const DESKTOP = { width: 1040, height: 825, budget: 150 * 1024 };
const PHONE = { width: 390, height: 490, budget: 80 * 1024 };

const browser = await chromium.launch();

async function openDemo(options) {
  const context = await browser.newContext({ colorScheme: 'dark', serviceWorkers: 'block', ...options });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await context.addInitScript(() => {
    localStorage.setItem('cookie_consent_v1', 'rejected');
    sessionStorage.setItem('demo_guide_visit', 'closed'); // подсказки демо на снимке не нужны
  });
  const page = await context.newPage();
  await page.goto(`${origin}/demo`, { timeout: 120_000 });
  const name = page.locator('.tiptap .char-mention-first').first();
  await name.waitFor({ timeout: 120_000 });
  await page.evaluate(() => document.fonts.ready);
  // Лендинг показывает студию, а не демо: без замков и в обычном порядке разделов (SidebarNav).
  await page.evaluate((order) => {
    const nav = document.querySelector('nav[aria-label="Разделы книги"]');
    if (!nav) return; // на телефоне меню закрыто
    const items = [...nav.querySelectorAll('a')];
    nav.querySelectorAll('.sb-item-lock').forEach((el) => el.remove());
    for (const label of order) {
      const item = items.find((el) => el.textContent === label);
      if (!item) throw new Error(`В меню демо нет раздела «${label}»`);
      if (!item.hasAttribute('aria-current')) item.querySelector('.sb-item-title').style.color = 'var(--ink-2)';
      nav.append(item);
    }
    const closed = nav.querySelector('.sb-demo-closed');
    const missed = closed.querySelector('a');
    if (missed) throw new Error(`Раздела «${missed.textContent}» нет в списке: он пропал бы со снимка`);
    closed.remove();
  }, ['Дэшборд', 'Манускрипт', 'Персонажи', 'Хронология', 'Энциклопедия', 'Заметки', 'Структура', 'Карта мира']);
  return { context, page, name };
}

/** Прямоугольник элемента в координатах кадра. */
async function boxIn(locator, clip) {
  const box = await locator.boundingBox();
  const round = (n) => Math.round(n * 10) / 10;
  return { x: round(box.x - clip.x), y: round(box.y - clip.y), w: round(box.width), h: round(box.height) };
}

/** Без потерь: текст интерфейса не портится. Не укладывается в бюджет — решает владелец. */
async function toWebp(png, { budget }, file) {
  const path = `public/hero/${file}`;
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'png_pipe', '-i', 'pipe:0',
    '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-quality', '100', path,
  ], { input: png });
  const webp = await readFile(path);
  if (webp.length > budget) {
    throw new Error(`${file}: ${(webp.length / 1024).toFixed(1)} КБ, не укладывается в ${budget / 1024} КБ`);
  }
  console.log(`${file}: ${(webp.length / 1024).toFixed(1)} КБ`);
  return `/hero/${file}?v=${createHash('sha1').update(webp).digest('hex').slice(0, 8)}`;
}

/** Сначала снимок без карточки, затем карточка открывается — только чтобы узнать её место. */
async function shoot({ context, page, name }, frame, clip, open, file) {
  await page.waitForTimeout(600);
  const png = await page.screenshot({ clip, scale: 'device' });
  const nameBox = await boxIn(name, clip);
  await open();
  const card = page.locator('.ym-hide-content', { hasText: 'Открыть карточку' });
  await card.waitFor({ timeout: 5_000 });
  await page.waitForTimeout(400);
  const cardBox = await boxIn(card, clip);
  const src = await toWebp(png, frame, file);
  await context.close();
  return { src, width: frame.width, height: frame.height, name: nameBox, card: { x: cardBox.x, y: cardBox.y } };
}

async function desktop() {
  const demo = await openDemo({ viewport: { width: DESKTOP.width, height: 900 }, deviceScaleFactor: 2 });
  const banner = await demo.page.locator('.demo-banner').boundingBox();
  await demo.page.setViewportSize({ width: DESKTOP.width, height: Math.round(DESKTOP.height + banner.height) });
  const clip = { x: 0, y: banner.height, width: DESKTOP.width, height: DESKTOP.height };
  const hover = async () => {
    const box = await demo.name.boundingBox();
    const x = box.x + box.width * 0.96;
    const y = box.y + box.height * 0.6;
    await demo.page.mouse.move(x - 40, y - 20);
    await demo.page.mouse.move(x, y, { steps: 5 });
  };
  return shoot(demo, DESKTOP, clip, hover, 'editor-desktop.webp');
}

async function phone() {
  const demo = await openDemo({
    viewport: { width: PHONE.width, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
  });
  // Первая строка абзаца перед героем уходит под панель инструментов — тогда карточка выше плашки про куки.
  await demo.name.evaluate((el) => {
    let scroller = el.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    const paragraph = el.closest('p');
    const first = paragraph.previousElementSibling ?? paragraph;
    const line = parseFloat(getComputedStyle(first).lineHeight);
    scroller.scrollTop += first.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 2 + line;
  });
  const toolbar = await demo.page.locator('.editor-toolbar').boundingBox();
  const clip = { x: 0, y: toolbar.y, width: PHONE.width, height: PHONE.height };
  return shoot(demo, PHONE, clip, () => demo.name.tap(), 'editor-phone.webp');
}

try {
  await mkdir('public/hero', { recursive: true });
  const shots = { desktop: await desktop(), phone: await phone() };
  await writeFile('src/data/heroCapture.ts', `// Пишет scripts/capture-hero.mjs — не править руками.
export interface HeroShot {
  src: string;
  /** CSS-пиксели кадра; сама картинка вдвое плотнее. */
  width: number;
  height: number;
  /** Первое упоминание героя в кадре. */
  name: { x: number; y: number; w: number; h: number };
  /** Левый верхний угол карточки героя. */
  card: { x: number; y: number };
}

export const HERO_CAPTURE: { desktop: HeroShot; phone: HeroShot } = ${JSON.stringify(shots, null, 2)};
`);
  console.log(JSON.stringify(shots, null, 2));
} finally {
  await browser.close();
}
