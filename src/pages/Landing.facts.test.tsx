// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null, initializing: false }) }));
vi.mock('../components/LandingFeaturesSection', () => ({ LandingFeatures: () => null }));
vi.mock('../components/LandingStartSection', () => ({ LandingStart: () => null }));
vi.mock('../components/LandingPricingSection', () => ({ LandingPricing: () => null }));

import Landing from './Landing';

let root: Root;
let host: HTMLDivElement;

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('FAQ лендинга', () => {
  it('говорит, кому ещё виден текст и сколько хранится история версий', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });

    const faq = host.querySelector('#faq')!.textContent!;
    // Ссылка для чтения и соавторы существуют: «доступ только у вас» без оговорки — неправда.
    expect(faq).toContain('пока сами не пригласите соавтора или не создадите ссылку для чтения');
    expect(faq).toContain('Ссылку можно отозвать');
    // Цифры — из триггера prune_chapter_versions; именованные версии создаются только на Pro.
    expect(faq).toContain('Бесплатно хранятся 10 последних автокопий главы, на Pro автокопии за 30 дней и версии с вашими названиями');
    // Без оплаты «ничего не удаляется» неправда: автокопии сокращаются (D-21), но не сразу, а при следующей
    // автокопии главы. Именованные версии не чистятся, на Free их только не видно (B-78).
    expect(faq).toContain('Когда вы продолжите писать главу, в её истории останутся 10 последних автокопий');
    expect(faq).toContain('Версии с вашими названиями сохранятся и снова откроются на Pro');
    // Сценариев нет в плане: обещать их поддержку нельзя.
    expect(faq).not.toContain('на дорожной карте');
    expect(faq).not.toContain('Никто не блокирует и не удаляет ваши данные');
  });
});

describe('подвал лендинга', () => {
  it('делит ссылки между столбцами поровну и не теряет ни одной страницы', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(createElement(MemoryRouter, null, createElement(Landing))); });

    const columns = [...host.querySelectorAll('.lnd-footer-grid > div')].slice(1);
    expect(columns.map((c) => c.querySelectorAll('a').length)).toEqual([5, 5, 5]);
    const hrefs = [...host.querySelectorAll('.lnd-footer-grid a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining([
      '#features', '/import-docx', '/svyazi-personazhey', '#pricing', '#faq',
      '/anketa-personazha', '/generator-imen', '/avtorskiy-list', '/docx-v-fb2', '/programmy-dlya-pisateley',
      '/help', '/changelog', '/roadmap', 'https://t.me/avtorstudio_app', 'https://vk.com/avtorstudio_app',
      '/login', '/login?tab=signup',
    ]));
  });
});

describe('разметка для поисковиков', () => {
  it('называет те же форматы экспорта, что и тарифы', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('экспорт TXT/HTML/Markdown');
    expect(html).toContain('экспорт EPUB/FB2/DOCX/PDF');
  });
});
