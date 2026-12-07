import { describe, it, expect } from 'vitest';
import { containsWhole } from './textContainment';

describe('containsWhole', () => {
  it.each([
    ['дописано в конец абзаца', '<p>кот спал</p>', '<p>кот спал долго</p>'],
    ['новый абзац', '<p>кот</p>', '<p>кот</p><p>пёс</p>'],
    ['вставка в середину', '<p>кот спал</p>', '<p>кот крепко спал</p>'],
    ['тот же текст', '<p>кот</p>', '<p>кот</p>'],
    ['было пусто', '', '<p>кот</p>'],
  ])('%s: старый текст сохранён', (_name, older, newer) => {
    expect(containsWhole(newer, older)).toBe(true);
  });

  it.each([
    ['слово заменено', '<p>кот спал</p>', '<p>пёс спал</p>'],
    ['удаление', '<p>кот спал</p>', '<p>кот</p>'],
    ['вставки в двух местах', '<p>кот спал</p>', '<p>рыжий кот спал долго</p>'],
    ['переписано длиннее', '<p>кот</p>', '<p>совсем другой текст</p>'],
  ])('%s: что-то потерялось бы', (_name, older, newer) => {
    expect(containsWhole(newer, older)).toBe(false);
  });
});
