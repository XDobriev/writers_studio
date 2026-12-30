// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const { goal } = vi.hoisted(() => ({ goal: vi.fn() }));
vi.mock('../lib/analytics', () => ({ trackGoal: goal }));
import WritingAppsPage from './WritingAppsPage';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  goal.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(MemoryRouter, null, createElement(WritingAppsPage))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const click = (label: string) => act(() => {
  [...host.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
});
const rows = () => [...host.querySelectorAll('.wapps tbody tr')].map((r) => r.querySelector('th a')?.textContent ?? '—');
const status = () => host.querySelector('.wapps [role="status"]')!.textContent;

describe('/programmy-dlya-pisateley', () => {
  it('один H1, запросы в title, наша программа подписана, таблица целиком видна без фильтра', () => {
    expect([...host.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Программы для писателей']);
    expect(document.title).toMatch(/Программы для писателей.*приложения для написания книг/);
    expect(rows()).toEqual(['Авторская студия', 'Google Документы', 'Microsoft Word', 'Novelist', 'Scrivener', 'Story Architect', 'yWriter', 'Стол Писателя']);
    expect(host.querySelector('.wapps__own')!.textContent).toContain('наш продукт');
    expect(host.textContent).toContain('Одна из восьми программ наша');
  });

  it('условие поднимает подходящие, остальные остаются с причиной; «Сбросить» возвращает всё', () => {
    click('Без облака');
    expect(status()).toBe('Подходят: 4 из 8');
    expect(rows()).toEqual(['Microsoft Word', 'Scrivener', 'Story Architect', 'yWriter', '—', 'Авторская студия', 'Google Документы', 'Novelist', 'Стол Писателя']);
    expect(host.querySelector('.wapps__own')!.textContent).toContain('Не подходит: работа без облака');
    click('На русском');
    expect(host.textContent).toContain('Не подтверждено: русский интерфейс');
    expect(goal.mock.calls).toEqual([['apps_filter']]);
    click('Сбросить');
    expect(status()).toBe('Программ: 8');
    expect(host.querySelector('.wapps__miss')).toBeNull();
  });

  it('в сцене отношения меняются от главы к главе', () => {
    const now = () => host.querySelector('.asheet__history [aria-current]')!.textContent;
    expect(now()).toBe('Глава 3проводник, которого она наняла');
    click('Глава 5');
    expect(now()).toContain('скрывает приписку');
    expect(host.querySelector('.asheet__paper h2')!.textContent).toBe('Карты, которые лгут');
  });

  it('адрес известен карте сайта, пререндеру, nginx, первому кадру и llms.txt; на страницу ведут ссылки', () => {
    for (const file of [
      'scripts/generate-sitemap.mjs', 'scripts/prerender.mjs', 'index.html', 'public/llms.txt', 'public/llms-full.txt',
      'src/pages/Landing.tsx', 'src/components/PublicPage.tsx',
    ]) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).toContain('/programmy-dlya-pisateley');
    }
    // Маршрут, редирект с .html и карты Метрики во фрейме.
    expect(readFileSync(resolve(process.cwd(), 'deploy/nginx.conf'), 'utf8').match(/programmy-dlya-pisateley/g)).toHaveLength(3);
  });
});
