// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  findHits,
  findPlainHits,
  htmlToDoc,
  renameSearchPair,
  replaceHitsInDoc,
  replacePlainHits,
  resolveHit,
} from './bookSearch';

const hits = (html: string, query: string) => findHits(htmlToDoc(html), query);
const matches = (html: string, query: string) => hits(html, query).map((h) => h.match);

describe('findHits', () => {
  it('курсив на половине слова не мешает', () => {
    expect(matches('<p>ел<em>ка</em></p>', 'елка')).toEqual(['елка']);
  });

  it('&nbsp; находится обычным пробелом, мягкие переносы вычищены', () => {
    expect(matches('<p>в&nbsp;до&shy;ме</p>', 'в доме')).toEqual(['в\u00a0доме']);
  });

  it('совпадение не переходит через абзац, <br>, пункт списка и цитату', () => {
    const html = '<p>раз</p><p>два<br>три</p><ul><li><p>четыре</p></li><li><p>пять</p></li></ul><blockquote><p>шесть</p></blockquote>';
    for (const q of ['раздва', 'раз два', 'дватри', 'два три', 'четыре пять', 'пять шесть']) expect(matches(html, q)).toEqual([]);
    expect(matches(html, 'три')).toEqual(['три']);
    expect(matches(html, 'четыре')).toEqual(['четыре']);
    expect(matches(html, 'шесть')).toEqual(['шесть']);
  });

  it('идут по порядку текста, с фразой вокруг', () => {
    const found = hits('<p>Первый кот спал.</p><h2>Кот и пёс</h2>', 'кот');
    expect(found.map((h) => [h.before, h.match, h.after])).toEqual([
      ['Первый ', 'кот', ' спал.'],
      ['', 'Кот', ' и пёс'],
    ]);
    expect(found[0].from).toBeLessThan(found[1].from);
  });

  it('длинная фраза вокруг обрезается по словам и помечается многоточием', () => {
    const [hit] = hits(`<p>${'слово '.repeat(20)}иголка${' слово'.repeat(20)}</p>`, 'иголка');
    expect(hit.before.startsWith('…слово ')).toBe(true);
    expect(hit.after.endsWith('слово…')).toBe(true);
    expect(hit.before.length).toBeLessThan(50);
    expect(hit.after.length).toBeLessThan(50);
  });

  it('после точки или запятой многоточие не удваивает знак', () => {
    const [dot] = hits('<p>У маяка, медленно поднялся наверх, зажёг её. Внизу шумело море.</p>', 'маяк');
    expect(dot.after).toBe('а, медленно поднялся наверх, зажёг её…');
    const [whole] = hits('<p>У маяка было тихо.</p>', 'маяк');
    expect(whole.after).toBe('а было тихо.');
  });

  it('пустой и короткий запрос ничего не находит', () => {
    expect(hits('<p>кот</p>', 'к')).toEqual([]);
  });
});

describe('resolveHit', () => {
  const target = (html: string, index: number) => ({ ...hits(html, 'кот')[index], index });
  const html = '<p>Рыжий кот спал у печки.</p><p>Чёрный кот ловил мышей.</p>';

  it('берёт совпадение с тем же номером', () => {
    expect(resolveHit(hits(html, 'кот'), target(html, 1))).toBe(1);
  });

  it('текст выше дописали — находит то же место по фразе', () => {
    const changed = '<p>Новый абзац про кота.</p>' + html;
    expect(resolveHit(hits(changed, 'кот'), target(html, 1))).toBe(2);
  });

  it('одинаковые фразы различаются по номеру', () => {
    const twins = '<p>кот спит</p><p>кот спит</p><p>кот спит</p>';
    expect(resolveHit(hits(twins, 'кот'), target(twins, 2))).toBe(2);
  });

  it('фразы больше нет — −1, даже если слово встречается в другом месте', () => {
    expect(resolveHit(hits('<p>Совсем иной кот.</p>', 'кот'), target(html, 1))).toBe(-1);
    expect(resolveHit([], target(html, 0))).toBe(-1);
  });
});

describe('replaceHitsInDoc', () => {
  it('заменяет выбранные совпадения и сохраняет форматирование', () => {
    const doc = htmlToDoc('<p><strong>Иней</strong> ждала у башни. <em>Иней</em> кивнула.</p>');
    const found = findHits(doc, 'Иней');
    expect(found).toHaveLength(2);

    expect(replaceHitsInDoc(doc, found, 'Рута'))
      .toBe('<p><strong>Рута</strong> ждала у башни. <em>Рута</em> кивнула.</p>');
    // Только второе совпадение — первое не трогается.
    expect(replaceHitsInDoc(doc, [found[1]], 'Рута'))
      .toBe('<p><strong>Иней</strong> ждала у башни. <em>Рута</em> кивнула.</p>');
  });

  it('пустая замена удаляет найденное и бережёт двойной пробел через keepSpaces', () => {
    const doc = htmlToDoc('<p>Старый кот спал.</p>');
    const found = findHits(doc, 'кот');
    expect(replaceHitsInDoc(doc, found, '')).toBe('<p>Старый&nbsp; спал.</p>');
  });

  it('ё/е и несколько абзацев заменяются без сдвига позиций', () => {
    const doc = htmlToDoc('<p>Елка стояла.</p><p>Под ёлкой кот.</p>');
    const found = findHits(doc, 'елка');
    expect(replaceHitsInDoc(doc, found, 'Сосна')).toBe('<p>Сосна стояла.</p><p>Под ёлкой кот.</p>');
  });
});

describe('findPlainHits / replacePlainHits', () => {
  it('находит и заменяет в тексте хронологии по тем же правилам', () => {
    const text = 'Союз Стена и Иней.\nИней нашла карту.';
    const found = findPlainHits(text, 'иней', 'description');
    expect(found).toHaveLength(2);
    expect(found[0].field).toBe('description');
    expect(replacePlainHits(text, [found[0]], 'Рута')).toBe('Союз Стена и Рута.\nИней нашла карту.');
    expect(replacePlainHits(text, found, 'Рута')).toBe('Союз Стена и Рута.\nРута нашла карту.');
  });
});

describe('renameSearchPair', () => {
  it('отрезает общую фамилию или имя, если оставшаяся часть не короче двух знаков', () => {
    expect(renameSearchPair('Иней Ворон', 'Рута Ворон')).toEqual({ query: 'Иней', replace: 'Рута' });
    expect(renameSearchPair('Анна Петрова', 'Анна Орлова')).toEqual({ query: 'Петрова', replace: 'Орлова' });
    expect(renameSearchPair('Иван Петров', 'Олег Сидоров')).toEqual({ query: 'Иван Петров', replace: 'Олег Сидоров' });
    expect(renameSearchPair('Мира', 'Мира Орлова')).toEqual({ query: 'Мира', replace: 'Мира Орлова' });
  });
});
