// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findHits, htmlToDoc, resolveHit } from './bookSearch';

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
