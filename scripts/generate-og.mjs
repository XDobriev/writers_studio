#!/usr/bin/env node
// Картинка превью ссылки (public/og.png). Запуск из любой папки: node scripts/generate-og.mjs
// После смены картинки увеличить ?v= у og:image и twitter:image в index.html.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, 'public/og.png');
const b64 = (p) => readFileSync(join(root, p)).toString('base64');

const serif = 'node_modules/@fontsource-variable/source-serif-4/files/source-serif-4';
const sans = 'node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans';
const ranges = { cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116', latin: 'U+0000-00FF,U+2013-2014,U+2018-201E,U+2026' };
const face = (family, file, sub, weight, style = 'normal') =>
  `@font-face{font-family:'${family}';src:url(data:font/woff2;base64,${b64(file)}) format('woff2');font-weight:${weight};font-style:${style};unicode-range:${ranges[sub]}}`;
const fonts = Object.keys(ranges).flatMap((s) => [
  face('SS4', `${serif}-${s}-wght-normal.woff2`, s, '200 900'),
  face('SS4', `${serif}-${s}-wght-italic.woff2`, s, '200 900', 'italic'),
  face('Sans', `${sans}-${s}-400-normal.woff2`, s, 400),
  face('Sans', `${sans}-${s}-500-normal.woff2`, s, 500),
]).join('');

const html = `<!doctype html><meta charset="utf-8"><style>${fonts}
*{margin:0;padding:0;box-sizing:border-box}
body{width:1500px;height:789px;overflow:hidden;position:relative;background:oklch(0.165 0.012 50);color:oklch(0.95 0.008 80);font-family:SS4}
.glow{position:absolute;inset:0;background:radial-gradient(900px 700px at 82% 18%,oklch(0.78 0.10 90 / .16),transparent 70%)}
.brand{position:absolute;left:92px;top:78px;display:flex;align-items:center;gap:20px;font-size:40px;font-weight:600}
.brand img{width:72px;height:72px}
h1{position:absolute;left:92px;top:224px;font-size:86px;line-height:1.08;letter-spacing:-.022em;font-weight:600;white-space:nowrap}
h1 em{font-weight:500;color:oklch(0.72 0.15 38)}
.sub{position:absolute;left:92px;top:560px;font:400 32px/1.45 Sans;color:oklch(0.78 0.012 80);width:760px}
.url{position:absolute;left:92px;bottom:58px;font:500 28px Sans;color:oklch(0.715 0.012 70)}
.sheet{position:absolute;left:1000px;width:580px;height:860px;top:78px;border-radius:6px;box-shadow:0 30px 80px oklch(0 0 0 / .55)}
.back{background:oklch(0.88 0.020 85);transform:rotate(-1.5deg)}
.front{background:oklch(0.965 0.014 85);color:oklch(0.22 0.02 60);transform:rotate(3deg);padding:70px 56px}
.kicker{font:500 19px Sans;letter-spacing:.2em;text-transform:uppercase;color:oklch(0.42 0.02 60)}
.front h2{font-size:38px;line-height:1.15;margin:16px 0 22px;letter-spacing:-.01em;white-space:nowrap}
.rule{width:46px;height:2px;background:oklch(0.55 0.16 35);margin-bottom:30px}
.front p{font-size:27px;line-height:1.72;width:410px}
.front p+p{text-indent:1.4em;margin-top:6px}
</style>
<div class="glow"></div>
<div class="brand"><img src="data:image/svg+xml;base64,${b64('public/favicon.svg')}">Авторская студия</div>
<h1>От первого<br>предложения<br>до <em>готовой книги</em></h1>
<div class="sub">Главы, персонажи, карта мира и хронология —<br>в одном редакторе</div>
<div class="url">avtorstudio.com</div>
<div class="sheet back"></div>
<div class="sheet front">
  <div class="kicker">Глава первая</div>
  <h2>Город, которого нет</h2>
  <div class="rule"></div>
  <p>Корна исчезла за одну ночь, и никто из тех, кто жил в Терее, не желал в это верить.</p>
  <p>Иней Ворон узнала об этом в архиве, на третьем этаже башни, где пахло железом и сушёным мхом…</p>
</div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 789 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out });
await browser.close();
