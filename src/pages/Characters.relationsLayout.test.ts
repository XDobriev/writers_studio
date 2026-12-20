import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles/character-relationships.css', 'utf8');

/** Тела всех правил, чей селектор целиком совпадает с одним из перечисленных. */
function ruleBodies(selector: string): string[] {
  return [...css.matchAll(new RegExp(`^\\s*(?:${selector})\\s*\\{([^}]*)\\}`, 'gm'))].map((m) => m[1]);
}

describe('вкладка «Связи» карточки персонажа', () => {
  // Ширину карточки задаёт один контейнер в Characters.tsx. Собственный max-width у блока
  // делал вкладку уже соседних и оставлял пустую полосу справа.
  it('не ограничивает свою ширину сама', () => {
    const rules = ruleBodies('(?:\\.rel-block)?\\.rel-workspace');

    expect(rules.length).toBeGreaterThan(0);
    for (const body of rules) expect(body).not.toMatch(/(?:^|;)\s*(?:max-)?width\s*:/);
  });

  // SVG графа по размеру равен рамке вокруг героев, а подсветка и орбиты шире неё:
  // с обрезкой по краю SVG за графом виден прямоугольник.
  it('не обрезает подсветку графа по краям SVG', () => {
    expect(ruleBodies('\\.rel-atlas \\.rel-graph').join(';')).toMatch(/(?:^|;)\s*overflow\s*:\s*visible/);
  });
});
