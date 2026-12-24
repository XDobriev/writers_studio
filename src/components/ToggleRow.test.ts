// Чекбокс в ToggleRow невидим: фокус показывает переключатель, а прокрутку к строке
// по Tab обеспечивает position: relative у самой строки.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/design-system.css', import.meta.url), 'utf8');

it('фокус с клавиатуры на переключателе виден, и список к нему прокручивается', () => {
  expect(css).toMatch(/\.toggle-row \{ position: relative; \}/);
  expect(css).toMatch(/\.toggle-row input:focus-visible \+ span,[^{]*\{ outline: 2px solid var\(--accent\)/);
});
