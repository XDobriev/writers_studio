// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ImportDocxPage from './ImportDocxPage';
import CharacterLinksPage from './CharacterLinksPage';
import Changelog from './Changelog';
import Roadmap from './Roadmap';
import { RELEASES, ROAD_SLOTS } from '../data/releases';

const auth = vi.hoisted(() => ({ session: null as object | null }));
vi.mock('../lib/auth', () => ({ useAuth: () => auth }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function mount(node: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(MemoryRouter, null, node));
  });
}

afterEach(() => {
  if (root) { act(() => root!.unmount()); root = null; }
  if (host) { host.remove(); host = null; }
  auth.session = null;
});

describe('Поисковые страницы и метаданные (G-22)', () => {
  it('/import-docx показывает H1, перенос заголовков, честные ограничения и ссылки на демо и регистрацию', () => {
    mount(createElement(ImportDocxPage));
    expect(host!.querySelector('h1')?.textContent).toContain('Word');
    expect(host!.textContent).toContain('Таблицы Word');
    expect(host!.textContent).toContain('режима рецензирования');
    expect(host!.querySelector('a[href="/demo"]')).not.toBeNull();
    expect(host!.querySelector('a[href="/login?tab=signup"]')).not.toBeNull();
    expect(document.title).toContain('Импорт рукописи из Word');
  });

  it('/svyazi-personazhey показывает H1, отношения по главам и ссылки на демо и регистрацию', () => {
    mount(createElement(CharacterLinksPage));
    expect(host!.querySelector('h1')?.textContent).toContain('Связи персонажей');
    expect(host!.textContent).toContain('историю отношений по главам');
    expect(host!.querySelector('a[href="/demo"]')).not.toBeNull();
    expect(host!.querySelector('a[href="/login?tab=signup"]')).not.toBeNull();
    expect(document.title).toContain('Связи персонажей');
  });

  it('/import-docx прямо говорит, что комментарии не переносятся, а правки принимаются', () => {
    mount(createElement(ImportDocxPage));
    expect(host!.textContent).toContain('Комментарии на полях не переносятся');
    expect(host!.textContent).toContain('вставленное останется, удалённое пропадёт');
  });

  it('/import-docx не обещает того, чего импорт не делает: цитаты и удаление разделов', () => {
    mount(createElement(ImportDocxPage));
    expect(host!.textContent).not.toMatch(/цитат/i);
    expect(host!.textContent).not.toMatch(/убрать лишние/i);
  });

  it('/import-docx показывает списки с маркерами, а не сплошным текстом', () => {
    mount(createElement(ImportDocxPage));
    const lists = Array.from(host!.querySelectorAll('ul'));
    expect(lists.length).toBeGreaterThan(0);
    // Глобальный стиль .as снимает маркеры у всех списков.
    for (const list of lists) expect(list.getAttribute('style')).toContain('list-style: disc');
  });

  it('/svyazi-personazhey ведёт в демо на героев и не обещает там историю по главам', () => {
    mount(createElement(CharacterLinksPage));
    expect(host!.querySelector('a[href="/demo?view=characters"]')).not.toBeNull();
    expect(host!.textContent).toContain('Историю по главам вы ведёте уже в своей книге');
  });

  it('/svyazi-personazhey даёт сравнить главы: выбор главы меняет роли обоих героев', () => {
    mount(createElement(CharacterLinksPage));
    const roles = () => [...host!.querySelectorAll('.lnd-rel dd')].map((d) => d.textContent);
    expect(roles()).toEqual(['Проводник', 'Заказчица']);
    act(() => { [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Глава 6')!.click(); });
    expect(roles()).toEqual(['Единственный свидетель', 'Попутчица']);
  });

  it('/svyazi-personazhey предупреждает, что для второго тома нужен платный тариф', () => {
    mount(createElement(CharacterLinksPage));
    expect(host!.textContent).toContain('для второго тома нужен Pro или Lifetime');
  });

  it('у каждой пререндеренной страницы адрес с .html уводит на чистый, и она названа в llms.txt', () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
    const routes = [...read('scripts/prerender.mjs').matchAll(/path: '\/([^']+)', out:/g)].map((m) => m[1]);
    expect(routes).toContain('import-docx');
    const redirected = read('deploy/nginx.conf').match(/location ~ \^\/\(([^)]+)\)\\\.html\$/)?.[1].split('|') ?? [];
    expect([...redirected].sort()).toEqual([...routes].sort());
    for (const file of ['public/llms.txt', 'public/llms-full.txt']) {
      expect(read(file)).toContain('/import-docx');
      expect(read(file)).toContain('/svyazi-personazhey');
    }
  });

  it('/changelog содержит ссылку на демо внизу страницы', () => {
    mount(createElement(Changelog));
    // Дорожная карта обещает даты сделанного здесь.
    for (const item of ['Энциклопедия книги', 'Полный архив', 'Замена по всей книге', 'Поиск по всей книге', 'Места с карты', 'Калькулятор авторских листов', 'Анкета персонажа', 'Семь дней Pro', 'Конвертер Word']) {
      expect(host!.textContent, item).toContain(item);
    }
    for (const { title, text = '' } of RELEASES) {
      expect(host!.textContent, title).toContain(title);
      expect(host!.textContent, title).toContain(text);
    }
    expect(host!.querySelectorAll('main time')).toHaveLength(RELEASES.length);
    expect(host!.querySelector('a[href="/demo"]')).not.toBeNull();
  });

  it('/changelog: внизу гостю предлагают демо и регистрацию, вошедшему — его книги', () => {
    const end = () => [...host!.querySelectorAll('.news__end a')].map((a) => a.getAttribute('href'));
    mount(createElement(Changelog));
    expect(end()).toEqual(['/demo', '/login?tab=signup']);
    act(() => root!.unmount());
    host!.remove();
    auth.session = { user: {} };
    mount(createElement(Changelog));
    expect(end()).toEqual(['/books']);
  });

  it('/changelog: ссылки на месяцы ведут к своим разделам, пустых подзаголовков нет', () => {
    mount(createElement(Changelog));
    const months = [...host!.querySelectorAll<HTMLAnchorElement>('.news-months a')];
    expect(months.length).toBeGreaterThan(6);
    for (const a of months) expect(host!.querySelector(`[id="${a.getAttribute('href')!.slice(1)}"] h2`)?.textContent).toBe(a.textContent);
    for (const rest of host!.querySelectorAll('.news__rest')) expect(rest.nextElementSibling!.children.length).toBeGreaterThan(0);
  });

  it('/changelog: в примере замены снятая отметка оставляет прежнее слово', () => {
    mount(createElement(Changelog));
    const example = host!.querySelector('.news-ex--replace')!;
    expect(example.querySelectorAll('ins')).toHaveLength(3);
    act(() => example.querySelector<HTMLInputElement>('input')!.click());
    expect(example.querySelectorAll('ins')).toHaveLength(2);
    expect(example.textContent).toContain('Отмечено 2 из 3');
  });

  it('/roadmap показывает пройденный путь по месяцам, не обещает сроков и известна всем спискам страниц', () => {
    mount(createElement(Roadmap));
    const points = [...host!.querySelectorAll<HTMLButtonElement>('.road__field button')];
    expect(points.length).toBeLessThanOrEqual(ROAD_SLOTS);
    expect(points[0].textContent).toContain('Первая версия');
    const shown = () => [...host!.querySelectorAll('.road__done section')].filter((s) => !(s as HTMLElement).hidden).map((s) => s.textContent!);
    expect(points.filter((p) => p.getAttribute('aria-pressed') === 'true')).toEqual([points.at(-1)]);
    expect(shown()).toHaveLength(1);
    act(() => points[0].click());
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain('ссылка для чтения');
    // Скрытые месяцы тоже лежат на странице: их видит поиск.
    expect(host!.querySelector('.road__done')!.textContent).toContain('Энциклопедия книги');
    expect(host!.querySelector('.road__next')!.textContent).not.toMatch(/энциклопеди|20\d\d|январ|феврал|март/i);
    expect(host!.querySelector('a[href="/changelog"]')).not.toBeNull();
    for (const file of ['scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt', 'src/pages/Landing.tsx', 'src/components/NewsTabs.tsx']) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).toContain('/roadmap');
    }
  });

  it('index.html содержит валидный JSON-LD с месячным периодом и годовой ценой Pro и пререндер новых страниц', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match![1]) as Array<{ offers?: Array<{ name: string; price: string; priceSpecification?: { unitCode?: string } }> }>;
    const offers = parsed[0]?.offers ?? [];
    const proMonthly = offers.find((o) => o.price === '399');
    const proAnnual = offers.find((o) => o.price === '3490');
    expect(proMonthly?.priceSpecification?.unitCode).toBe('MON');
    expect(proAnnual?.priceSpecification?.unitCode).toBe('ANN');
    expect(html).toContain("'/import-docx'");
    expect(html).toContain("'/svyazi-personazhey'");
  });
});
