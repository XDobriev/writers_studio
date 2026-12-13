import { describe, expect, it } from 'vitest';
import { SAMPLE_CHARACTERS } from './sampleCharacters';

describe('SAMPLE_CHARACTERS', () => {
  it('три героя в порядке учебной книги (лимит Free — 3)', () => {
    expect(SAMPLE_CHARACTERS.map((c) => c.name)).toEqual(['Иней Ворон', 'Стен Кальм', 'Лето Маркис']);
  });

  it('первой идёт протагонист с цитатой без двойных кавычек', () => {
    expect(SAMPLE_CHARACTERS[0]).toMatchObject({ role: 'protagonist', position: 0 });
    expect(SAMPLE_CHARACTERS[0].quote.startsWith('„Город, которого нет“')).toBe(true);
  });
});
