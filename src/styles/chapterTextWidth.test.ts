import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Текст главы только для чтения: широкая картинка, длинное слово и блок кода не уходят за край окна.
const css = readFileSync('src/styles/design-system.css', 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
const has = (selector: string, declaration: string) =>
  rules.some(([, selectors, body]) => selectors.split(',').some((s) => s.trim().endsWith(selector)) && body.includes(declaration));

describe('текст главы помещается по ширине', () => {
  it.each(['.version-dialog', '.rp-chapter-text', '.book-preview-prose'])('%s: картинка и код', (area) => {
    expect(has(`${area} img`, 'max-width: 100%')).toBe(true);
    expect(has(`${area} pre`, 'white-space: pre-wrap')).toBe(true);
  });

  it('окно версии переносит длинное слово в тексте и в названии, но не рвёт подписи кнопок', () => {
    expect(has('.version-dialog .dialog__body', 'overflow-wrap: anywhere')).toBe(true);
    expect(has('.version-dialog__title', 'overflow-wrap: anywhere')).toBe(true);
    expect(has('.version-dialog', 'overflow-wrap')).toBe(false);
  });
});
