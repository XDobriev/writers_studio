import { describe, it, expect } from 'vitest';
import { findCharacterAt, findMentionedCharacters } from './characterMatching';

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
