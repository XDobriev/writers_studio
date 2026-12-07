import { describe, it, expect } from 'vitest';
import { findMentionedCharacters, type MatchSource } from './characterMatching';

const ch = (id: string, name: string, aliases: string[] = []): MatchSource => ({ id, name, aliases });

/** Упомянут ли единственный персонаж в тексте. */
const mentioned = (character: MatchSource, text: string) =>
  findMentionedCharacters(text, [character]).length === 1;

describe('части имени', () => {
  const mira = ch('mira', 'Мира Ветрова');

  it.each(['Мира вошла', 'Ветрова молчала', 'Он был у Ветровой', 'Мира Ветрова ушла', 'Миры Ветровой не было'])(
    'находит «Мира Ветрова» в «%s»',
    (text) => expect(mentioned(mira, text)).toBe(true),
  );

  it.each(['Он ждал Миру', 'Наступил конец мира', 'Подуло ветром', 'Ветром сдуло шляпу', 'Треснуло ветровое стекло'])(
    'не находит «Мира Ветрова» в «%s»',
    (text) => expect(mentioned(mira, text)).toBe(false),
  );

  it('мужская фамилия склоняется, омонимы не цепляются', () => {
    const petr = ch('petr', 'Пётр Ветров');
    expect(mentioned(petr, 'Говорили с Ветровым')).toBe(true);
    expect(mentioned(petr, 'Подуло ветром')).toBe(false);
  });

  it('фамилия-прилагательное склоняется', () => {
    expect(mentioned(ch('t', 'Лев Толстой'), 'Письмо от Толстого')).toBe(true);
  });

  it('звание само по себе не считается, а с фамилией — считается и со строчной', () => {
    const watson = ch('w', 'Доктор Ватсон');
    expect(mentioned(watson, 'Ватсон кивнул')).toBe(true);
    expect(mentioned(watson, 'Позвали доктора Ватсона')).toBe(true);
    expect(mentioned(watson, 'Доктор уехал')).toBe(false);
  });

  it('строчные слова имени отдельно не ищутся', () => {
    const girl = ch('g', 'Девочка с косой');
    expect(mentioned(girl, 'Девочка вошла')).toBe(false);
    expect(mentioned(girl, 'Махнул косой')).toBe(false);
  });

  it('другое имя из двух слов не разрезается, но склоняется целиком', () => {
    const ivan = ch('i', 'Иван', ['Дядя Ваня']);
    expect(mentioned(ivan, 'Гостили у дяди Вани')).toBe(true);
    expect(mentioned(ivan, 'Пришёл дядя Вася')).toBe(false);
    expect(mentioned(ivan, 'Дядя уехал')).toBe(false);
  });
});

describe('заглавная буква', () => {
  it('имя с заглавной в карточке ищется только с заглавной', () => {
    const lev = ch('lev', 'Лев');
    expect(mentioned(lev, 'Лев встал')).toBe(true);
    expect(mentioned(lev, 'В клетке спал лев')).toBe(false);
    expect(mentioned(lev, 'Поверните налево')).toBe(false);
    expect(mentioned(ch('a', 'Анна'), 'АННА!')).toBe(true);
  });

  it('прозвище, записанное строчными, ищется в любом регистре', () => {
    const old = ch('o', 'Матвей', ['старик']);
    expect(mentioned(old, 'Подошёл старик')).toBe(true);
    expect(mentioned(old, 'Старик молчал')).toBe(true);
  });
});

describe('короткие имена и добавленные формы', () => {
  it('короткое имя само в падежах не ищется', () => {
    expect(mentioned(ch('a', 'Аня'), 'Ани нет дома')).toBe(false);
    expect(mentioned(ch('l', 'Лев'), 'Льва не было')).toBe(false);
  });

  it('добавленная форма сравнивается буква в букву', () => {
    const mira = ch('m', 'Мира', ['Мирой']);
    expect(mentioned(mira, 'Пошёл за Мирой')).toBe(true);
    expect(mentioned(mira, 'Пришёл Мирон')).toBe(false);

    const lev = ch('l', 'Лев', ['Львом']);
    expect(mentioned(lev, 'Пошли со Львом')).toBe(true);
    expect(mentioned(lev, 'Поезд на Львов')).toBe(false);
  });

  it('форма короткого прозвища тоже точная', () => {
    const anna = ch('a', 'Анна', ['Аня', 'Аней']);
    expect(mentioned(anna, 'Сидел с Аней')).toBe(true);
    expect(mentioned(anna, 'Прочёл Анейрина')).toBe(false);
  });
});

describe('буквы вне русского и латинского алфавита', () => {
  it.each(['Гүлнәр', 'Андрій', 'André'])('«%s» находит само себя', (name) => {
    expect(mentioned(ch('x', name), `Вошёл ${name}.`)).toBe(true);
  });
});

describe('номера в именах', () => {
  it('римская цифра не часть имени', () => {
    const petr = ch('p', 'Пётр III');
    expect(mentioned(petr, 'Глава III')).toBe(false);
    expect(mentioned(petr, 'Указ Петра III')).toBe(true);
  });

  it('порядковое слово не часть имени, а с именем находится и со строчной', () => {
    const petr = ch('p', 'Пётр Первый');
    expect(mentioned(petr, 'Первый снег')).toBe(false);
    expect(mentioned(petr, 'При Петре первом')).toBe(true);
  });
});

describe('тёзки', () => {
  const vetrova = ch('vet', 'Мира Ветрова');
  const sokolova = ch('sok', 'Мира Соколова');

  it('одинокое общее имя не засчитывается никому', () => {
    expect(findMentionedCharacters('Мира вошла', [vetrova, sokolova])).toEqual([]);
  });

  it('фамилия и полное имя находят своего', () => {
    expect(findMentionedCharacters('Соколова вошла', [vetrova, sokolova])).toEqual(['sok']);
    expect(findMentionedCharacters('Мира Ветрова вошла', [vetrova, sokolova])).toEqual(['vet']);
  });

  it('имя, записанное в карточке отдельно, побеждает часть чужого имени', () => {
    expect(findMentionedCharacters('Мира вошла', [vetrova, ch('solo', 'Мира')])).toEqual(['solo']);
    expect(findMentionedCharacters('Мира вошла', [vetrova, ch('sok', 'Мира Соколова', ['Мира'])])).toEqual(['sok']);
  });

  it('однофамильцы: общая форма никому, различимая — своему', () => {
    const family = [vetrova, ch('petr', 'Пётр Ветров')];
    expect(findMentionedCharacters('Ветрова молчала', family)).toEqual([]);
    expect(findMentionedCharacters('Ветров молчал', family)).toEqual(['petr']);
    expect(findMentionedCharacters('Говорил с Ветровой', family)).toEqual(['vet']);
    expect(findMentionedCharacters('Говорил с Ветровым', family)).toEqual(['petr']);
  });
});
