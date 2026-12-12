import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));

import { wordsOfGoalLabel } from './books';

describe('wordsOfGoalLabel: подпись «слов из цели»', () => {
  it('со словами и целью: «12 / 80 000 сл»', () => {
    expect(wordsOfGoalLabel(12, 80000)).toBe('12 / 80\u00a0000 сл');
  });

  it('без цели не пишет «/ 0»: только число слов', () => {
    expect(wordsOfGoalLabel(12, 0)).toBe('12 сл');
    expect(wordsOfGoalLabel(12, null)).toBe('12 сл');
    expect(wordsOfGoalLabel(12, undefined)).toBe('12 сл');
  });
});
