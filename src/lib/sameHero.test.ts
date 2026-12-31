import { describe, expect, it } from 'vitest';
import type { FoundHero } from './findHeroes';
import { mergeHeroes } from './heroSelection';
import { countedTwice, linkNames, refuse, sameHeroQuestions } from './sameHero';

const hero = (name: string, count: number, extra: Partial<FoundHero> = {}): FoundHero => ({
  key: name.toLowerCase(), name, also: [], perChapter: [count], count, snippet: `${name} вошел.`, place: false, ...extra,
});
const ask = async (heroes: FoundHero[], text = '') =>
  sameHeroQuestions(heroes, await linkNames(heroes, [text])).map((q) => `${q.into.name} = ${q.from.name}`);

describe('повод спросить', () => {
  it('уменьшительное имя: Петруша и Петр Андреич, Дунечка и Авдотья Романовна', async () => {
    expect(await ask([hero('Петр Андреич', 9), hero('Петруша', 5), hero('Савельич', 8)])).toEqual(['Петр Андреич = Петруша']);
    expect(await ask([hero('Дунечка', 9), hero('Авдотья Романовна', 5)])).toEqual(['Дунечка = Авдотья Романовна']);
  });

  it('имя и фамилия рядом, с отчеством и без', async () => {
    expect(await ask([hero('Пьер', 9), hero('Безухов', 5)], 'Вошел Пьер Безухов.')).toEqual(['Пьер = Безухов']);
    expect(await ask([hero('Анна Павловна', 9), hero('Шерер', 5)], 'Говорила Анна Павловна Шерер.')).toEqual(['Анна Павловна = Шерер']);
    expect(await ask([hero('Мармеладов', 9), hero('Семен Захарыч', 5)], 'К Семену Захарычу Мармеладову. Семена Захарыча Мармеладова.')).toEqual(['Мармеладов = Семен Захарыч']);
  });

  it('имя без отчества и с отчеством: это бывает один человек, а бывает два', async () => {
    expect(await ask([hero('Анна', 15), hero('Анна Сергеевна', 5)])).toEqual(['Анна = Анна Сергеевна']);
    expect(await ask([hero('Анна Сергеевна', 9), hero('Анна', 5)])).toEqual(['Анна Сергеевна = Анна']);
    expect(await ask([hero('Анна Каренина', 9), hero('Анна Шерер', 5)])).toEqual([]);
  });

  it('французские имена и притяжательное «’s»', async () => {
    expect(await ask([hero('Victor', 9), hero('d’Avrigny', 5)], 'Then Victor d’Avrigny spoke.')).toEqual(['Victor = d’Avrigny']);
    expect(await ask([hero('Dantès', 9), hero('Edmond', 5)], 'It was Edmond Dantès’s ship, and Edmond Dantès’s father.')).toEqual(['Dantès = Edmond']);
  });

  it('на карточке остаётся то имя, что чаще в книге', async () => {
    expect(await ask([hero('Софья Семеновна', 3), hero('Соня', 40)])).toEqual(['Соня = Софья Семеновна']);
  });
});

describe('спрашивать не о чем', () => {
  it('разные отчества, в том числе у того, кого уже объединили', async () => {
    expect(await ask([hero('Маша', 9, { also: ['Марья Ивановна'] }), hero('Мария Дмитриевна', 5)])).toEqual([]);
    expect(await ask([hero('Гринев', 9, { also: ['Петр Андреич'] }), hero('Андрей Петрович', 5)], 'Андрей Петрович Гринев.')).toEqual([]);
  });

  it('разные имена рядом и имена через запятую', async () => {
    expect(await ask([hero('Андрей', 9), hero('Николай', 5)], 'Андрей Николай Андрей Николай')).toEqual([]);
    expect(await ask([hero('Пьер', 9), hero('Кутузов', 5)], 'Пьер, Кутузов. Пьер Кутузову поклонился. Видел Пьера Кутузовым один раз.')).toEqual([]);
  });

  it('место и отчество без имени', async () => {
    expect(await ask([hero('Петр', 9), hero('Ростов', 5, { place: true })], 'Петр Ростов')).toEqual([]);
    expect(await ask([hero('Иван', 9), hero('Иванович', 5)], 'Иван Иванович')).toEqual([]);
  });
});

describe('ответы', () => {
  const family = [hero('Ростов', 90), hero('Николай', 50), hero('Петя', 20)];
  const text = 'Пришел Николай Ростов. Пришел Петя Ростов.';

  it('фамилия досталась одному из родных: про остальных не спрашиваем', async () => {
    const links = await linkNames(family, [text]);
    const [first] = sameHeroQuestions(family, links);
    expect([first.into.name, first.from.name]).toEqual(['Ростов', 'Николай']);
    const merged = mergeHeroes(family, first.from.key, first.into.key, countedTwice(first.from, first.into, links));
    expect(merged[0]).toMatchObject({ also: ['Николай'], count: 139 });
    expect(sameHeroQuestions(merged, links)).toEqual([]);
  });

  it('«разные» не повторяется, а о другом родственнике спросит', async () => {
    const links = await linkNames(family, [text]);
    const refused = refuse(new Set(), sameHeroQuestions(family, links)[0]);
    expect(sameHeroQuestions(family, links, refused).map((q) => q.from.name)).toEqual(['Петя']);
  });

  it('тёзки: Саша — и Александр, и Александра, сначала тот, кто чаще рядом', async () => {
    const heroes = [
      hero('Саша', 9, { perChapter: [5, 4, 0] }),
      hero('Александр Ильич', 6, { perChapter: [0, 0, 6] }),
      hero('Александра Петровна', 6, { perChapter: [3, 3, 0] }),
    ];
    const questions = sameHeroQuestions(heroes, new Map());
    expect(questions.map((q) => q.from.name)).toEqual(['Александра Петровна', 'Александр Ильич']);
  });
});

it('фраза-пример лучше в именительном падеже', async () => {
  const heroes = [hero('Пьер', 9), hero('Безухов', 5)];
  const [question] = sameHeroQuestions(heroes, await linkNames(heroes, ['Дом Пьера Безухова.\nВошел Пьер Безухов.']));
  expect(question.together).toEqual({ quote: 'Вошел Пьер Безухов.', mark: 'Пьер Безухов' });
});

it('отменённый поиск не доводится до конца', async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(linkNames([hero('Пьер', 9)], Array.from({ length: 400 }, () => 'Пьер '.repeat(20_000)), { signal: abort.signal })).rejects.toThrow('отменён');
});
