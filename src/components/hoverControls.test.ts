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
