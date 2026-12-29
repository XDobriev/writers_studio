import { describe, expect, it } from 'vitest';
import { daysInWork, formatDay, toLocalISODate, todayLocalISODate } from './dates';

describe('formatDay', () => {
  const now = new Date(2026, 11, 27, 12);

  it('в текущем году — без года', () => {
    expect(formatDay(new Date(2026, 10, 22, 12).toISOString(), 'long', now)).toBe('22 ноября');
    expect(formatDay(new Date(2026, 0, 1, 0, 0).toISOString(), 'long', now)).toBe('1 января');
  });

  it('дата другого года называет год, без «г.»', () => {
    expect(formatDay(new Date(2025, 10, 22, 12).toISOString(), 'long', now)).toBe('22 ноября 2025');
    expect(formatDay(new Date(2025, 11, 31, 23, 59).toISOString(), 'short', now)).toBe('31 дек. 2025');
  });
});

describe('daysInWork', () => {
  const created = new Date(2026, 11, 20, 11).toISOString();

  it('весь день одно число, как по календарю от даты создания', () => {
    for (const hour of [0, 10, 12, 23]) expect(daysInWork(created, new Date(2026, 11, 29, hour, 5))).toBe(9);
  });

  it('в день создания и назавтра — 1, через год и смену времени без сдвига', () => {
    expect(daysInWork(created, new Date(2026, 11, 20, 23, 59))).toBe(1);
    expect(daysInWork(created, new Date(2026, 11, 21, 0, 1))).toBe(1);
    expect(daysInWork(created, new Date(2027, 11, 20, 1))).toBe(365);
  });
});

describe('toLocalISODate', () => {
  it('совпадает с эталонным форматом en-CA на каждом дне нескольких лет', () => {
    const day = new Date(2023, 0, 1, 12);
    for (let i = 0; i < 366 * 4; i++) {
      expect(toLocalISODate(day)).toBe(day.toLocaleDateString('en-CA'));
      day.setDate(day.getDate() + 1);
    }
  });

  it('на границах суток и переходов на летнее время отдаёт ожидаемые литералы', () => {
    // Литералы, а не сравнение с toLocaleDateString: формат en-CA зависит от ICU в Node.
    expect(toLocalISODate(new Date(2026, 2, 29, 0, 30))).toBe('2026-03-29');   // ЕС: весна
    expect(toLocalISODate(new Date(2026, 9, 25, 23, 59))).toBe('2026-10-25');  // ЕС: осень
    expect(toLocalISODate(new Date(2024, 1, 29, 12))).toBe('2024-02-29');      // високосный день
    expect(toLocalISODate(new Date(1999, 11, 31, 23, 59, 59))).toBe('1999-12-31');
    expect(toLocalISODate(new Date(2000, 0, 1, 0, 0, 0))).toBe('2000-01-01');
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
