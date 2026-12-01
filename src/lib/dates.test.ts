import { describe, expect, it } from 'vitest';
import { toLocalISODate, todayLocalISODate } from './dates';

describe('toLocalISODate', () => {
  it('совпадает с эталонным форматом en-CA на каждом дне нескольких лет', () => {
    const day = new Date(2023, 0, 1, 12);
    for (let i = 0; i < 366 * 4; i++) {
      expect(toLocalISODate(day)).toBe(day.toLocaleDateString('en-CA'));
      day.setDate(day.getDate() + 1);
    }
  });

  it('дополняет месяц и день нулями', () => {
    expect(toLocalISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toLocalISODate(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('берёт локальную дату, а не UTC (поздний вечер остаётся тем же днём)', () => {
    expect(toLocalISODate(new Date(2026, 5, 15, 23, 59, 59))).toBe('2026-06-15');
    expect(toLocalISODate(new Date(2026, 5, 15, 0, 0, 1))).toBe('2026-06-15');
  });

  it('todayLocalISODate возвращает сегодняшнюю дату', () => {
    expect(todayLocalISODate()).toBe(toLocalISODate(new Date()));
  });
});
