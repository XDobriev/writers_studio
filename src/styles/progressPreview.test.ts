import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Рамка превью сжимается вместе с окном, а карточка была жёстко 390 px: на телефоне и ноутбуке её обрезало сверху и снизу.
describe('превью карточки прогресса', () => {
  it('высота карточки берётся от рамки, а не из числа', () => {
    const css = readFileSync('src/styles/design-system.css', 'utf8');
    expect(css).toMatch(/\.progress-preview \{[^}]*container-type: size;[^}]*min-height: 280px;/);
    expect(css).toMatch(/\.progress-preview canvas \{[^}]*max-height: 100cqh;/);
    expect(readFileSync('src/components/ShareProgressModal.tsx', 'utf8')).toContain('<canvas ref={canvasRef} />');
  });
});
