import { describe, expect, it } from 'vitest';
import { RELEASES, ROAD_SLOTS, releaseMonths, roadStops, shortDate, type Release } from './releases';

/** Сколько записей было в «Истории изменений» до переделки 28.12.2026. */
const BEFORE: Record<string, number> = {
  '2026-12-27': 2, '2026-12-26': 3, '2026-12-25': 6, '2026-12-24': 3, '2026-12-22': 2, '2026-12-21': 1, '2026-12-19': 1,
  '2026-12-15': 1, '2026-12-13': 2, '2026-12-06': 1, '2026-11-30': 1, '2026-11-06': 2, '2026-11-03': 4, '2026-10-28': 4,
  '2026-10-12': 4, '2026-09-24': 3, '2026-08-25': 3, '2026-07-15': 1, '2026-06-30': 2, '2026-06-29': 2, '2026-06-28': 4,
  '2026-06-27': 2,
};

const january: Release = { date: '2027-01-15', title: 'Новинка', road: 'Новинка января', point: 'Январская' };

describe('выпуски студии', () => {
  it('ни одна запись прежней истории не потерялась', () => {
    for (const [date, count] of Object.entries(BEFORE)) {
      expect(RELEASES.filter((r) => r.date === date).length, date).toBeGreaterThanOrEqual(count);
    }
  });

  it('даты настоящие, записи идут от новых к старым, названия не повторяются', () => {
    for (const { date } of RELEASES) {
      expect(date).toMatch(/^\d{4}-\d{2}(-\d{2})?$/);
      expect(Number.isNaN(Date.parse(date)), date).toBe(false);
    }
    const dates = RELEASES.map((r) => r.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(RELEASES.map((r) => r.title)).size).toBe(RELEASES.length);
  });

  it('пишет короткую дату', () => {
    expect(shortDate('2026-12-06')).toBe('6 дек');
    expect(shortDate('2026-05')).toBe('май');
  });

  it('собирает месяцы от нового к старому', () => {
    const months = releaseMonths();
    expect(months[0].releases[0]).toBe(RELEASES[0]);
    expect(months.at(-1)).toMatchObject({ id: '2026-05', name: 'Май', inName: 'мае', year: 2026 });
  });

  it('ведёт дорогу от первой версии до последнего месяца', () => {
    const stops = roadStops();
    expect(stops[0]).toMatchObject({ name: 'Май', point: 'Первая версия' });
    expect(stops.length).toBeLessThanOrEqual(ROAD_SLOTS);
    for (const stop of stops) expect(stop.items.length, stop.name).toBeGreaterThan(0);
    // Первым стоит то, чем подписана точка.
    expect(stops.find((s) => s.id === '2026-12')!.items[0]).toContain('Энциклопедия');
  });

  it('новый месяц вытесняет старый, но не начало пути', () => {
    const list = [january, ...RELEASES.filter((r) => r.date < '2027')];
    const stops = roadStops(list);
    expect(stops.map((s) => s.name)).toEqual(['Май', 'Июль', 'Октябрь', 'Ноябрь', 'Декабрь', 'Январь']);
    expect(stops.at(-1)).toMatchObject({ year: 2027, items: ['Новинка января'] });
  });

  it('не выдаёт планы за сделанное', () => {
    const text = JSON.stringify(RELEASES);
    expect(text).not.toMatch(/скоро|планиру|в работе|появится в/i);
    expect(text).not.toMatch(/комментари[йи] к тексту/i);
  });
});
