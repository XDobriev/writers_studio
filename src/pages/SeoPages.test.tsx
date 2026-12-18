// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ImportDocxPage from './ImportDocxPage';
import CharacterLinksPage from './CharacterLinksPage';
import Changelog from './Changelog';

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
});

describe('Поисковые страницы и метаданные (G-22)', () => {
  it('/import-docx показывает H1, перенос заголовков, честные ограничения и ссылки на демо и регистрацию', () => {
    mount(createElement(ImportDocxPage));
    expect(host!.querySelector('h1')?.textContent).toContain('Word');
    expect(host!.textContent).toContain('Таблицы Word');
    expect(host!.textContent).toContain('Режим рецензирования');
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

  it('/changelog содержит ссылку на демо внизу страницы', () => {
    mount(createElement(Changelog));
    expect(host!.querySelector('a[href="/demo"]')).not.toBeNull();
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
