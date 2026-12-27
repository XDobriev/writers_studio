import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Инлайновый outline или border сильнее стилей: в этих полях не было видно фокуса (WCAG 2.4.7).
describe('фокус в полях карточек карты и хронологии', () => {
  it.each([
    ['src/components/WorldMap.tsx', 7],
    ['src/components/TimelineEventCard.tsx', 4],
  ])('%s: поля не прячут рамку фокуса инлайновым стилем', (file, count) => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/outline: ?'none'/);
    const fields = [...source.matchAll(/<(?:input|textarea|select)\b[\s\S]*?className="[^"]*inline-field[\s\S]*?style=\{\{([\s\S]*?)\}\}/g)];
    expect(fields).toHaveLength(count);
    for (const [, style] of fields) expect(style).not.toMatch(/\bborder(Bottom)?:/);
  });

  it('фокус перекрашивает рамку, а у поля без рамки рисует черту', () => {
    const css = readFileSync('src/styles/design-system.css', 'utf8');
    expect(css).toMatch(/\.inline-field:focus-visible \{ border-color: var\(--accent\)/);
    expect(css).toMatch(/\.inline-field--bare:focus-visible \{[^}]*box-shadow: 0 2px 0 var\(--accent\)/);
  });
});
