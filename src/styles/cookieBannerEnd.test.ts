import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Баннер о куки закреплён у низа экрана. Без запаса в конце страницы последнюю кнопку
// («Начать писать бесплатно» на /changelog) нельзя было выкрутить из-под него.
const css = readFileSync('src/styles/design-system.css', 'utf8');
const pages = ['src/pages', 'src/components'].flatMap((dir) =>
  readdirSync(dir).filter((f) => f.endsWith('.tsx') && !f.includes('.test.')).map((f) => `${dir}/${f}`));

/** Публичные страницы, которые прокручиваются целиком, вместе с документом. */
const LONG_PAGES = [
  'Landing', 'Changelog', 'Roadmap', 'Offer', 'Terms', 'LegalPage', 'ImportDocxPage', 'CharacterLinksPage',
  'AuthorSheetPage', 'CharacterSheetPage', 'DocxToFb2Page', 'NameGeneratorPage', 'WritingAppsPage',
  'ShareBook', // «Следующая →» в конце главы
  'PublicPage', // общий каркас: страницы внутри него запас получают от него
];

const OWN_END = /<div className="as (doc-page|asheet-page)"/;

describe('конец публичной страницы не остаётся под баннером о куки', () => {
  it('запас равен месту, которое занимает баннер, и без него исчезает', () => {
    expect(css).toMatch(/\.doc-page::after, \.asheet-page::after \{[^}]*display: block; height: var\(--cookie-banner-space, 0px\)/);
  });

  it('окно экспорта целиком стоит над баннером: внизу у него «Скачать» и «Отмена»', () => {
    expect(css).toMatch(/\.export-page \{[^}]*box-sizing: border-box;[^}]*padding: var\(--export-gap\) 16px calc\(var\(--export-gap\) \+ var\(--cookie-banner-space, 0px\)\)/);
    const heights = [...css.matchAll(/\.export-dialog \{([^}]*)\}/g)].flatMap(([, body]) => body.match(/max-height: .*/g) ?? []);
    expect(heights.map((h) => h.trim())).toEqual(['max-height: max(460px, calc(100dvh - 2 * var(--export-gap) - var(--cookie-banner-space, 0px)));']);
    expect(readFileSync('src/pages/Export.tsx', 'utf8')).toContain('className="as export-page"');
  });

  it.each(LONG_PAGES)('%s', (name) => {
    const file = pages.find((f) => f.endsWith(`/${name}.tsx`))!;
    expect(readFileSync(file, 'utf8')).toMatch(name === 'PublicPage' ? OWN_END : new RegExp(`${OWN_END.source}|<PublicPage\\b`));
  });
});
