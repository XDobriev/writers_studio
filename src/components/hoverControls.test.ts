// Кнопки, которые появляются при наведении мыши, должны показываться и тому, кто работает с клавиатуры (B-55).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/design-system.css', import.meta.url), 'utf8');

it('меню книги появляется, когда фокус внутри карточки', () => {
  // Кнопка скрыта через visibility, поэтому фокус на неё сам не встанет.
  expect(css).toMatch(/\.book-card:focus-within \.book-card__menu-btn/);
});

it('кнопка удаления персонажа видна под клавиатурным фокусом', () => {
  expect(css).toMatch(/\.char-card__del:focus-visible[^{]*\{[^}]*opacity: 1/);
});

it('удаление персонажа — корзина на непрозрачном фоне, на телефоне нажимается на 44 px', () => {
  const page = readFileSync(new URL('../pages/Characters.tsx', import.meta.url), 'utf8');
  expect(page).toMatch(/className="char-card__del"[^]*?<Icon name="trash"/); // крестик читался как «закрыть»
  // Кнопка лежит на портрете: сквозь прозрачный фон значок терялся на картинке.
  expect(css).toMatch(/\.char-card__del \{[^}]*background: color-mix\(in oklch, var\(--danger\) 12%, var\(--surface\)\)/);
  // 36 px кнопки с рамкой в 1 px и по 5 px вокруг.
  expect(css).toMatch(/\.char-card__del \{ opacity: 1; width: 36px; height: 36px;[^}]*\}\s*\.char-card__del::after \{[^}]*inset: -5px/);
});

it('на телефоне портрет подписан «Загрузить» / «Сменить», а корзина на нём нажимается на 44 px', () => {
  const touch = css.match(/@media \(hover: none\) \{\s*\.char-portrait__delete[\s\S]*?\n\}/)?.[0] ?? '';
  // Мимо корзины — выбор файла: 32 px и по 6 вокруг.
  expect(touch).toMatch(/\.char-portrait__delete::after \{[^}]*inset: -6px/);
  // Наведения нет: без полосы ничто не говорило, что портрет можно поставить.
  expect(touch).toMatch(/\.char-portrait:not\(\.char-portrait--busy\) \.char-portrait__overlay \{[^}]*opacity: 1/);
});

it('«править» и «удалить» у заметки редактора на телефоне видны и нажимаются на 44 px', () => {
  // Невидимые, они всё равно срабатывали: касание даты рядом открывало правку.
  const touch = css.match(/@media \(hover: none\) \{\s*\.mn-actions[\s\S]*?\n\}/)?.[0] ?? '';
  expect(touch).toMatch(/\.mn-actions \{[^}]*opacity: 1/);
  expect(touch).toMatch(/\.mn-actions \.tb-btn \{[^}]*min-width: 44px; min-height: 44px/);
});

it('удаление связи — корзина: 28×28 мышью и 44×44 на телефоне', () => {
  const block = readFileSync(new URL('./CharacterRelationsBlock.tsx', import.meta.url), 'utf8');
  expect(block).toMatch(/className="rel-del-btn"[^\n]*<Icon name="trash"/); // стирает и историю связи: крестик читался как «закрыть»
  expect(css).toMatch(/\.rel-del-btn \{[^}]*width: 28px; height: 28px/);
  expect(css).toMatch(/@media \(hover: none\) \{\s*\.rel-del-btn \{ width: 44px; height: 44px; \}/);
});

it('ручки перетаскивания на телефоне 44×44: касание мимо значка открывало главу', () => {
  const touch = css.match(/@media \(hover: none\) \{\s*\.note-card__drag[\s\S]*?\n\}/)?.[0] ?? '';
  expect(touch).toMatch(/\.note-card__drag \{[^}]*width: 44px; height: 44px/);
  expect(touch).toMatch(/\.cork-card__drag \{[^}]*width: 44px; height: 44px/);
});

it('крестик удаления слова в словаре виден и без наведения', () => {
  const rule = css.match(/\.dict-del \{[^}]*\}/)?.[0] ?? '';
  expect(rule).toContain('color: var(--ink-4)');
  expect(rule).not.toMatch(/opacity/); // 0.25 давала контраст 1,4:1 вместо 3:1
});

it('роли персонажа на телефоне: 36 px и область касания 44, ряды не накладываются', () => {
  expect(css).toMatch(/\.char-roles button\.chip \{ height: 36px; \}/);
  const block = readFileSync(new URL('./CharacterHeroBlock.tsx', import.meta.url), 'utf8');
  expect(block).toMatch(/className="char-roles"[^>]*gap: 8/);
  expect(block).toContain("'chip tap-area'");
});

it('«найти в тексте» у персонажа на телефоне нажимается на 44 px', () => {
  const block = readFileSync(new URL('./CharacterHeroBlock.tsx', import.meta.url), 'utf8');
  expect(block).toContain('className="alias-find"');
  // 14 px самой строки + 24 вверх + 6 вниз: ниже уже имена.
  expect(css).toMatch(/\.alias-find::after \{[^}]*inset: -24px 0 -6px/);
});

it('вкладки карточки персонажа на телефоне не ниже 44 px', () => {
  expect(css).toMatch(/@media \(max-width: 768px\), \(pointer: coarse\) \{\s*\.tap-area[\s\S]*?\.char-tab \{ min-height: 44px; \}\s*\n\}/);
});

it('крестик удаления версии: 24×24 мышью и 44 px на телефоне', () => {
  expect(css).toMatch(/\.vc-del \{[^}]*width: 24px; height: 24px/);
  const panel = readFileSync(new URL('./VersionsPanel.tsx', import.meta.url), 'utf8');
  expect(panel).toMatch(/className="vc-del tap-area"/);
});

it('«Удалить» и «Отмена» в вопросе об удалении главы на телефоне 44 px и не вплотную', () => {
  expect(css).toMatch(/@media \(hover: none\) \{\s*\.inline-confirm \{ gap: 8px; \}\s*\.btn-inline-danger, \.btn-inline-cancel \{ min-height: 44px; \}/);
  for (const file of ['../pages/Outline.tsx', '../pages/Corkboard.tsx', './Sidebar/Sidebar.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(source, file).toMatch(/className="inline-confirm"[\s\S]{0,500}btn-inline-danger[\s\S]{0,500}btn-inline-cancel/);
  }
});
