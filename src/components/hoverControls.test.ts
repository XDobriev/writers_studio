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

it('ручки перетаскивания на телефоне 44×44: касание мимо значка открывало главу', () => {
  const touch = css.match(/@media \(hover: none\) \{\s*\.note-card__drag[\s\S]*?\n\}/)?.[0] ?? '';
  expect(touch).toMatch(/\.note-card__drag \{[^}]*width: 44px; height: 44px/);
  expect(touch).toMatch(/\.cork-card__drag \{[^}]*width: 44px; height: 44px/);
});

it('крестик удаления версии: 24×24 мышью и 44 px на телефоне', () => {
  expect(css).toMatch(/\.vc-del \{[^}]*width: 24px; height: 24px/);
  const panel = readFileSync(new URL('./VersionsPanel.tsx', import.meta.url), 'utf8');
  expect(panel).toMatch(/className="vc-del tap-area"/);
});
