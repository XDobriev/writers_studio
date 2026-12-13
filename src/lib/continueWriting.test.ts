import { describe, expect, it } from 'vitest';
import { describeLastEdit, forecastDays, lastWeekWriting, pagesLabel, pickContinueChapter } from './continueWriting';

const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi);

describe('pickContinueChapter', () => {
  it('берёт главу с самой свежей правкой', () => {
    const chapters = [
      { id: 'a', updated_at: at(2026, 12, 10).toISOString() },
      { id: 'b', updated_at: at(2026, 12, 12).toISOString() },
      { id: 'c', updated_at: at(2026, 12, 11).toISOString() },
    ];
    expect(pickContinueChapter(chapters)?.id).toBe('b');
  });

  it('при равных датах оставляет первую по порядку списка', () => {
    const same = at(2026, 12, 12).toISOString();
    expect(pickContinueChapter([{ id: 'a', updated_at: same }, { id: 'b', updated_at: same }])?.id).toBe('a');
  });

  it('для пустого списка возвращает null', () => {
    expect(pickContinueChapter([])).toBeNull();
  });
});

describe('describeLastEdit', () => {
  const now = at(2026, 12, 13, 9, 30);

  it('сегодня и вчера — со временем по местному календарю', () => {
    expect(describeLastEdit(at(2026, 12, 13, 0, 5).toISOString(), now)).toBe('сегодня в 00:05');
    expect(describeLastEdit(at(2026, 12, 12, 23, 59).toISOString(), now)).toBe('вчера в 23:59');
  });

  it('до недели — «N дней назад» с правильным склонением', () => {
    expect(describeLastEdit(at(2026, 12, 11).toISOString(), now)).toBe('2 дня назад');
    expect(describeLastEdit(at(2026, 12, 8).toISOString(), now)).toBe('5 дней назад');
  });

  it('неделя и больше — число и месяц', () => {
    expect(describeLastEdit(at(2026, 12, 2).toISOString(), now)).toBe('2 дек');
  });

  it('правка «из будущего» из-за разницы часов считается сегодняшней', () => {
    expect(describeLastEdit(at(2026, 12, 13, 23, 0).toISOString(), now)).toBe('сегодня в 23:00');
  });
});

describe('lastWeekWriting', () => {
  it('считает слова и пишущие дни за последние 7 прошедших дней, будущее пропускает', () => {
    const past = [0, 0, 0, 5, 0, 10, 20, 40, 30].map((delta) => ({ delta, future: false }));
    const cells = [...past, { delta: 0, future: true }, { delta: 0, future: true }];
    expect(lastWeekWriting(cells)).toEqual({ words: 105, days: 5 });
  });
});

describe('forecastDays', () => {
  it('показывает срок, когда темп установился и цель в пределах года', () => {
    expect(forecastDays(30_000, 200, 4)).toBe(150);
  });

  it('молчит при нереальном сроке (5378 дней)', () => {
    expect(forecastDays(80_000, 15, 5)).toBeNull();
  });

  it('молчит, пока автор писал меньше трёх дней за неделю', () => {
    expect(forecastDays(1_000, 100, 2)).toBeNull();
  });

  it('молчит без темпа и когда цель достигнута', () => {
    expect(forecastDays(1_000, 0.2, 7)).toBeNull();
    expect(forecastDays(0, 500, 7)).toBeNull();
  });

  it('ровно год ещё показывается, на день больше — нет', () => {
    expect(forecastDays(36_500, 100, 3)).toBe(365);
    expect(forecastDays(36_501, 100, 3)).toBeNull();
  });
});

describe('pagesLabel', () => {
  it('вместо «≈ 0 страниц» пишет «меньше страницы»', () => {
    expect(pagesLabel(90)).toBe('меньше страницы');
    expect(pagesLabel(124)).toBe('меньше страницы');
  });

  it('от 125 слов округляет до страниц А4 с верным склонением', () => {
    expect(pagesLabel(125)).toBe('≈ 1 страница А4');
    expect(pagesLabel(1_000)).toBe('≈ 4 страницы А4');
    expect(pagesLabel(1_250)).toBe('≈ 5 страниц А4');
  });

  it('без текста — «нет текста»', () => {
    expect(pagesLabel(0)).toBe('нет текста');
  });
});
