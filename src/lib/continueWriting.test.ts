import { describe, expect, it } from 'vitest';
import { averagePace, describeLastEdit, forecastDays, goalPercent, lastWeekWriting, pagesLabel, parseBookGoal, pickContinueChapter } from './continueWriting';

const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi);

describe('parseBookGoal', () => {
  it('разделители тысяч не превращают 70 000 в 70', () => {
    for (const text of ['70000', '70 000', '70\u00a0000 слов', '70.000', '70,000']) expect(parseBookGoal(text)).toBe(70000);
  });

  it('пустое поле — цели нет, а лишние цифры отбрасываются', () => {
    expect(parseBookGoal(' ')).toBeNull();
    expect(parseBookGoal('0')).toBe(0);
    expect(parseBookGoal('99999999999')).toBe(9999999);
  });
});

describe('pickContinueChapter', () => {
  it('берёт главу с самой свежей правкой', () => {
    const chapters = [
      { id: 'a', words: 0, updated_at: at(2026, 12, 10).toISOString() },
      { id: 'b', words: 0, updated_at: at(2026, 12, 12).toISOString() },
      { id: 'c', words: 0, updated_at: at(2026, 12, 11).toISOString() },
    ];
    expect(pickContinueChapter(chapters)?.id).toBe('b');
  });

  it('при равных датах оставляет первую по порядку списка', () => {
    const same = at(2026, 12, 12).toISOString();
    expect(pickContinueChapter([{ id: 'a', words: 0, updated_at: same }, { id: 'b', words: 0, updated_at: same }])?.id).toBe('a');
  });

  it('для пустого списка возвращает null', () => {
    expect(pickContinueChapter([])).toBeNull();
  });

  // F-32: `words` — сколько слов было в главах, когда автор последний раз набирал текст на этом устройстве.
  describe('на этом устройстве уже писали', () => {
    const ch = (id: string, words: number, minute: number) => ({ id, words, updated_at: `2026-12-31T10:${String(minute).padStart(2, '0')}:00Z` });
    const typed = { key: 'a', words: { a: 100, b: 50 } };

    it('смена статуса или номера другой главы не уводит от той, где писали', () => {
      expect(pickContinueChapter([ch('a', 120, 1), ch('b', 50, 9)], typed)?.id).toBe('a');
    });
    it('в другой главе позже писали с другого устройства — открывается она', () => {
      expect(pickContinueChapter([ch('a', 120, 1), ch('b', 80, 9)], typed)?.id).toBe('b');
    });
    it('другая глава изменилась раньше, чем писали здесь, — остаёмся здесь', () => {
      expect(pickContinueChapter([ch('a', 120, 9), ch('b', 80, 1)], typed)?.id).toBe('a');
    });
    it('новая пустая глава не уводит, новая с текстом уводит', () => {
      expect(pickContinueChapter([ch('a', 120, 1), ch('c', 0, 9)], typed)?.id).toBe('a');
      expect(pickContinueChapter([ch('a', 120, 1), ch('c', 7, 9)], typed)?.id).toBe('c');
    });
    // `at` — время сервера, когда набранное здесь записалось: статус и нумерация его не двигают.
    it('у здешней главы позже сменили статус — работу с другого устройства это не прячет', () => {
      expect(pickContinueChapter([ch('a', 120, 9), ch('b', 80, 5)], { ...typed, at: '2026-12-31T10:01:00Z' })?.id).toBe('b');
      expect(pickContinueChapter([ch('a', 120, 9), ch('b', 80, 5)], { ...typed, at: '2026-12-31T10:06:00Z' })?.id).toBe('a');
    });
    it('главу, где писали, удалили — прежнее правило', () => {
      expect(pickContinueChapter([ch('b', 50, 1), ch('c', 0, 9)], typed)?.id).toBe('c');
    });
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

  it('правка прошлого года называет год', () => {
    expect(describeLastEdit(at(2025, 11, 22).toISOString(), now)).toMatch(/^22 ноя\S* 2025$/);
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

describe('averagePace', () => {
  it('слова импортированной рукописи не считаются написанными', () => {
    expect(averagePace(52_000, 52_000, 1)).toBeNull();
    expect(averagePace(52_600, 52_000, 3)).toBe(200);
  });

  it('молчит, когда от импорта осталось меньше, чем принесли, и когда среднее меньше слова', () => {
    expect(averagePace(40_000, 52_000, 5)).toBeNull();
    expect(averagePace(0, 0, 1)).toBeNull();
    expect(averagePace(3, 0, 30)).toBeNull();
  });

  it('без импорта — слова книги на день', () => {
    expect(averagePace(1_500, 0, 10)).toBe(150);
  });
});

describe('goalPercent', () => {
  it('перевыполненную цель показывает как есть, а не обрезает до 100', () => {
    expect(goalPercent(90_500, 80_000)).toBe(113);
  });

  it('100% — только когда цель достигнута', () => {
    expect(goalPercent(79_900, 80_000)).toBe(99);
    expect(goalPercent(80_000, 80_000)).toBe(100);
  });

  it('до цели округляет как обычно, без цели — 0', () => {
    expect(goalPercent(52_000, 80_000)).toBe(65);
    expect(goalPercent(0, 80_000)).toBe(0);
    expect(goalPercent(500, 0)).toBe(0);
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
