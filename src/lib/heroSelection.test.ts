import { describe, expect, it } from 'vitest';
import type { FoundHero } from './findHeroes';
import { allowed, mergeHeroes, preselect, withoutKnown } from './heroSelection';

const hero = (name: string, perChapter: number[], extra: Partial<FoundHero> = {}): FoundHero => ({
  key: name.toLowerCase(), name, also: [], perChapter, count: perChapter.reduce((a, b) => a + b, 0), snippet: '', place: false, ...extra,
});

describe('preselect', () => {
  it('восемь самых частых из двенадцати', () => {
    const heroes = Array.from({ length: 12 }, (_, i) => hero(`Имя${i}`, [20 - i, 1, 0]));
    expect(preselect(heroes, 3)).toEqual(heroes.slice(0, 8).map((h) => h.key));
  });

  it('герой одной главы отмечен только в книге из одной-двух глав', () => {
    expect(preselect([hero('Хлопуша', [0, 7, 0, 0, 0])], 5)).toEqual([]);
    expect(preselect([hero('Хлопуша', [0, 7])], 2)).toEqual(['хлопуша']);
  });

  it('место не отмечается', () => {
    expect(preselect([hero('Оренбург', [3, 3, 3], { place: true })], 3)).toEqual([]);
  });
});

describe('allowed', () => {
  it('оставляет первых по порядку выбора', () => {
    expect(allowed(['a', 'b', 'c', 'd'], 3)).toEqual(['a', 'b', 'c']);
    expect(allowed(['a', 'b'], Infinity)).toEqual(['a', 'b']);
    expect(allowed(['a'], -1)).toEqual([]);
  });
});

describe('mergeHeroes', () => {
  const heroes = [hero('Марья Ивановна', [1, 2]), hero('Маша', [4, 0], { also: ['Машенька'] }), hero('Зурин', [0, 5])];

  it('складывает упоминания и собирает другие имена', () => {
    const merged = mergeHeroes(heroes, 'маша', 'марья ивановна');
    expect(merged.map((h) => h.name)).toEqual(['Марья Ивановна', 'Зурин']);
    expect(merged[0]).toMatchObject({ also: ['Маша', 'Машенька'], perChapter: [5, 2], count: 7 });
  });

  it('не повторяет имена и ничего не делает с самим собой', () => {
    const twice = mergeHeroes([hero('Пётр', [1], { also: ['Петя'] }), hero('Петя', [1], { also: ['Пётр'] })], 'петя', 'пётр');
    expect(twice[0].also).toEqual(['Петя']);
    expect(mergeHeroes(heroes, 'маша', 'маша')).toEqual(heroes);
  });
});

describe('withoutKnown', () => {
  it('скрывает того, кто уже заведён, в том числе по другому имени', () => {
    const found = [hero('Пугачев', [3]), hero('Маша', [3]), hero('Зурин', [3])];
    const known = [{ id: '1', name: 'Емельян Пугачёв' }, { id: '2', name: 'Марья Ивановна', aliases: ['Маша'] }];
    expect(withoutKnown(found, known).map((h) => h.name)).toEqual(['Зурин']);
    expect(withoutKnown(found, [])).toHaveLength(3);
  });
});
