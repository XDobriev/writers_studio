import { describe, it, expect } from 'vitest';
import { buildCharacterMatchers, characterRegExp, findCharacterAt, findMentionedCharacters, type MatchSource } from './characterMatching';

const mentions = (alias: string, text: string) =>
  findMentionedCharacters(text, [{ id: 'c', name: alias }]).length === 1;

describe('ё/е', () => {
  it('«Пётр» находится в тексте с «ё» и с «е»', () => {
    expect(mentions('Пётр', 'Пётр пришёл')).toBe(true);
    expect(mentions('Пётр', 'Петр пришёл')).toBe(true);
  });

  it('длинное имя с «ё» находится в падежной форме', () => {
    expect(mentions('Алёна', 'Он ждал Алёну у ворот')).toBe(true);
    expect(mentions('Алёна', 'Он ждал Алену у ворот')).toBe(true);
  });

  it('имя без «ё» находит текст с «ё», и наоборот', () => {
    expect(mentions('Семен', 'Семён кивнул')).toBe(true);
    expect(mentions('Фёдор', 'Федор кивнул')).toBe(true);
  });

  it('не совпадает с частью другого слова', () => {
    expect(mentions('Лев', 'Налево')).toBe(false);
    expect(mentions('Лев', 'Лёв сказал')).toBe(true);
    expect(mentions('Анна', 'Ан молчал')).toBe(false);
  });
});

describe('стем не короче 4 символов', () => {
  it('«Мария» не находит «март», но находит падежные формы', () => {
    expect(mentions('Мария', 'В Марте было холодно')).toBe(false);
    expect(mentions('Мария', 'Он любил Марию')).toBe(true);
  });

  it('«Ольга» не находит «ольха»', () => {
    expect(mentions('Ольга', 'Под Ольхой')).toBe(false);
    expect(mentions('Ольга', 'С Ольгой')).toBe(true);
  });

  it('спецсимволы в имени не ломают шаблон', () => {
    expect(mentions('R2-D2 (дроид)', 'Пискнул R2-D2.')).toBe(true);
    expect(mentions('Мария (тётя)', 'Пришла Мария.')).toBe(true);
    expect(mentions('?!', 'Что?!')).toBe(false);
  });
});

describe('findCharacterAt — персонаж под курсором', () => {
  const characters = [
    { id: 'mira', name: 'Мира Ветрова' },
    { id: 'anna', name: 'Анна' },
  ];
  const text = 'Анна позвала Миру Ветрову домой';

  it('находит по любому слову полного имени', () => {
    expect(findCharacterAt(text, text.indexOf('Миру') + 1, characters)).toBe('mira');
    expect(findCharacterAt(text, text.indexOf('Ветрову'), characters)).toBe('mira');
    expect(findCharacterAt(text, 0, characters)).toBe('anna');
  });

  it('вне имён возвращает null', () => {
    expect(findCharacterAt(text, text.indexOf('позвала') + 1, characters)).toBeNull();
  });
});

// B-36: прозвище, совпадающее со словом из имени («Петрова» у Анны Петровой), ищется точно и
// не отнимает у Ивана Петрова его фамилию в других падежах.
describe('тёзки: прозвище, равное слову из имени', () => {
  const ivan: MatchSource = { id: 'ivan', name: 'Иван Петров' };
  const anna: MatchSource = { id: 'anna', name: 'Анна Петрова', aliases: ['Петрова'] };
  const who = (text: string, list: MatchSource[] = [ivan, anna]) => findMentionedCharacters(text, list);

  it('фамилия Ивана остаётся за Иваном, пока Анне добавлено прозвище «Петрова»', () => {
    expect(who('Петров пришёл')).toEqual(['ivan']);
    expect(who('Он говорил с Петровым')).toEqual(['ivan']);
    expect(who('Иван Петров пришёл')).toEqual(['ivan']);
  });

  it('само прозвище находит Анну, а до его добавления текст про Петрова тот же', () => {
    expect(who('Петрова пришла')).toEqual(['anna']);
    expect(who('Петров пришёл', [ivan, { ...anna, aliases: [] }])).toEqual(['ivan']);
  });

  it('падежная форма прозвища тоже не уводит фамилию Ивана', () => {
    const withForm = { ...anna, aliases: ['Петрова', 'Петровой'] };
    expect(who('Петров пришёл', [ivan, withForm])).toEqual(['ivan']);
    expect(who('Он говорил с Петровым', [ivan, withForm])).toEqual(['ivan']);
    expect(who('Он говорил с Петровой', [ivan, withForm])).toEqual(['anna']);
  });
});

// B-41: апостроф бывает прямым, типографским и модификатором; слово-звание ищется по падежам, не по основе.
describe('апостроф в имени', () => {
  it.each(["Д'Артаньян", 'Д’Артаньян', 'Дʼартаньян'])('имя «%s» находит любой из трёх апострофов', (name) => {
    expect(mentions(name, "Д'Артаньян вынул шпагу")).toBe(true);
    expect(mentions(name, 'Д’Артаньян вынул шпагу')).toBe(true);
    expect(mentions(name, 'Дʼартаньян вынул шпагу')).toBe(true);
  });

  it('имя из нескольких слов с апострофом находится целиком', () => {
    const hero: MatchSource = { id: 'c', name: "Шарль д'Артаньян" };
    const body = buildCharacterMatchers([hero]).get('c')!.body!;
    expect(characterRegExp(body).exec('Тут был Шарль д’Артаньян и ушёл')?.[0]).toBe('Шарль д’Артаньян');
  });

  it('апостроф в шаблоне не принимает посторонние знаки', () => {
    expect(mentions("Д'Артаньян", 'Д-Артаньян вынул шпагу')).toBe(false);
    expect(mentions("Д'Артаньян", 'ДАртаньян вынул шпагу')).toBe(false);
  });
});

describe('слово-звание как прозвище', () => {
  const old = (text: string) => findMentionedCharacters(text, [{ id: 'c', name: 'Хранитель', aliases: ['старик'] }]).length === 1;

  it('находит свои падежи в любом регистре', () => {
    expect(old('Старик кивнул')).toBe(true);
    expect(old('Он заметил старика')).toBe(true);
    expect(old('Подошёл к старику')).toBe(true);
    expect(old('Говорил со Стариком')).toBe(true);
  });

  it('не находит «старый», «стараясь», «старт»', () => {
    expect(old('Старый дом скрипел')).toBe(false);
    expect(old('Стараясь не шуметь, он вышел')).toBe(false);
    expect(old('Назначили старт')).toBe(false);
  });

  it('«королева» находит и обычные падежи, не только фамильные', () => {
    const queen = (text: string) => findMentionedCharacters(text, [{ id: 'c', name: 'Хранительница', aliases: ['королева'] }]).length === 1;
    expect(queen('Королева вошла')).toBe(true);
    expect(queen('Поклон королеве')).toBe(true);
    expect(queen('Гнев королевы')).toBe(true);
    expect(queen('Видел королеву')).toBe(true);
  });
});

describe('characterRegExp', () => {
  it('граница слова — любая буква или цифра, а не только русская', () => {
    const lev = characterRegExp('Лев');
    for (const near of 'яЁїґөқzÀéßŁğαωԱბאع0_') {
      expect(lev.test(`${near}Лев`), near).toBe(false);
      expect(lev.test(`Лев${near}`), near).toBe(false);
    }
    for (const near of [' ', '-', '«', '—', '.', '\u00ad', '\u00a0', '’', '×', '😀', '。']) {
      expect(lev.test(`${near}Лев${near}`), near).toBe(true);
    }
  });

  it('на 150 героях выражения собираются быстро (T-50)', () => {
    const cast = Array.from({ length: 150 }, (_, i) => ({ id: String(i), name: `Герой${'абвгдежзик'[i % 10]}${'лмнопрстуф'[Math.floor(i / 10)% 10]}${i > 99 ? 'ш' : ''}ов` }));
    const started = performance.now();
    const matchers = buildCharacterMatchers(cast);
    for (const { body } of matchers.values()) characterRegExp(body!, 'gu').test('Здесь никого нет.');
    // Было около 500 мс; запас на загруженную машину.
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('имя латиницей (F-31)', () => {
  const found = (name: string, text: string) => findMentionedCharacters(text, [{ id: 'a', name }]).length > 0;

  it('находится целиком, с притяжательным «s» и русским окончанием', () => {
    for (const text of ['Dantès spoke', 'Dantès’s hand', "Dantès's hand", 'DANTÈS']) expect(found('Dantès', text), text).toBe(true);
    expect(found('Morrel', 'the Morrels')).toBe(true);
    expect(found('Jackson', 'позвал Jacksonа')).toBe(true);
  });

  it('не находит похожие имена с той же основой', () => {
    expect(found('Marie', 'Marius spoke')).toBe(false);
    expect(found('Louis', 'Louise spoke')).toBe(false);
    expect(found('Carol', 'Caroline spoke')).toBe(false);
    expect(found('Dantès', 'Dante spoke')).toBe(false);
  });
});
