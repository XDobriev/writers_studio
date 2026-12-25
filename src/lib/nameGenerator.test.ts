import { describe, expect, it } from 'vitest';
import { CITY, ENGLISH, FANTASY, RUSSIAN } from '../data/nameParts';
import {
  clashes, femaleSurname, generateNames, isPronounceable, looksAlike, parseTaken, seededRandom, type NameOptions,
} from './nameGenerator';

const base: NameOptions = { kind: 'russian', gender: 'female', surname: true, taken: [] };
const make = (over: Partial<NameOptions>, seed = 1, count = 12) => generateNames({ ...base, ...over }, count, seededRandom(seed));

describe('генератор имён', () => {
  it('фамилия согласуется с полом', () => {
    expect(['Соколов', 'Королёв', 'Зимин', 'Горский', 'Полевой', 'Нагорный'].map(femaleSurname))
      .toEqual(['Соколова', 'Королёва', 'Зимина', 'Горская', 'Полевая', 'Нагорная']);
    // Каждая фамилия словаря умеет женский род.
    expect(RUSSIAN.surname.filter((s) => femaleSurname(s) === s)).toEqual([]);
    for (const name of make({})) expect(name).toMatch(/^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+(?:а|ая)$/);
    for (const name of make({ gender: 'male' })) expect(name).toMatch(/(?:ов|ев|ёв|ин|ий|ой|ый)$/);
    // Английская фамилия по-русски от пола не зависит.
    for (const name of make({ kind: 'english' })) expect(ENGLISH.surname).toContain(name.split(' ')[1]);
  });

  it('в словарях нет повторов и латинских букв', () => {
    const lists = [...Object.values(RUSSIAN), ...Object.values(ENGLISH), FANTASY.start, FANTASY.male, FANTASY.female, ...Object.values(CITY)];
    for (const list of lists) {
      expect(new Set(list).size).toBe(list.length);
      for (const word of list) expect(word).toMatch(/^[А-ЯЁа-яё]+$/);
    }
    expect(FANTASY.middle.join('')).toMatch(/^[а-яё]+$/);
  });

  it('имена не повторяются и начинаются с разных букв', () => {
    for (const kind of ['russian', 'english', 'fantasy', 'city'] as const) {
      const names = make({ kind }, 3);
      expect(names).toHaveLength(12);
      expect(new Set(names.map((n) => n[0])).size, `${kind}: ${names.join()}`).toBeGreaterThanOrEqual(9);
      const words = names.flatMap((n) => n.split(' '));
      expect(new Set(words).size).toBe(words.length);
    }
  });

  it('не предлагает имён, похожих на героев книги, в том числе по фамилии', () => {
    const taken = parseTaken('Иней Ворон, Лето; Маркис');
    expect(taken).toEqual(['Иней', 'Ворон', 'Лето', 'Маркис']);
    for (let seed = 1; seed < 60; seed++) {
      expect(make({ taken }, seed).filter((n) => clashes(n, taken))).toEqual([]);
    }
    expect(looksAlike('Марина', 'Марианна')).toBe(true);
    expect(looksAlike('Алина', 'Полина')).toBe(true);
    expect(looksAlike('Ёлка', 'Егор')).toBe(true);
    expect(looksAlike('Марина', 'Зоя')).toBe(false);
  });

  it('все буквы заняты: имена всё равно есть, но не те же самые', () => {
    const taken = [...RUSSIAN.female.filter((n, i, all) => all.findIndex((m) => m[0] === n[0]) === i)];
    const names = make({ taken, surname: false });
    expect(names).toHaveLength(12);
    expect(names.filter((n) => taken.includes(n))).toEqual([]);
  });

  it('добирает к оставленным именам и не повторяет показанные', () => {
    const keep = ['Анна', 'Вера'];
    const names = make({ keep, surname: false, seen: new Set(['Зоя', 'Яна']) }, 5);
    expect(names.slice(0, 2)).toEqual(keep);
    expect(names).toHaveLength(12);
    expect(names).not.toContain('Зоя');
    expect(names).not.toContain('Яна');
  });

  it('вымышленные имена читаются вслух', () => {
    expect(isPronounceable('Эйнегар')).toBe(true);
    for (const bad of ['Галлан', 'Мармар', 'Аэия', 'Тэрсдрик', 'Нейара', 'Хуйла', 'Исрана', 'Исранель']) expect(isPronounceable(bad), bad).toBe(false);
    for (let seed = 1; seed < 40; seed++) {
      for (const name of make({ kind: 'fantasy', gender: seed % 2 ? 'male' : 'female' }, seed)) {
        expect(name.length).toBeLessThanOrEqual(8);
        expect(isPronounceable(name), name).toBe(true);
      }
    }
  });

  it('каждая часть фэнтезийного имени хоть где-то годится', () => {
    for (const gender of ['male', 'female'] as const) {
      for (const end of FANTASY[gender]) {
        expect(FANTASY.start.some((start) => isPronounceable(start + end)), end).toBe(true);
      }
    }
  });

  it('название города не повторяет корень и не сдваивает гласную', () => {
    for (let seed = 1; seed < 80; seed++) {
      for (const name of make({ kind: 'city' }, seed)) {
        expect(name).not.toMatch(/(?:оо|Горногор|Озёрнозёр)/i);
      }
    }
  });
});
