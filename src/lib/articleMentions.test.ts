import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { articleMatchSources, articleQuotes, articleTitleFromSelection, findMentionedArticle } from './articleMentions';
import { findMentionedCharacters } from './characterMatching';
import type { Article } from './encyclopedia';

const a = (title: string, patch: Partial<Article> = {}): Article => ({
  id: title, book_id: 'b', user_id: 'u', title, aliases: [], category: null, body: '', match_lowercase: true,
  created_at: '', updated_at: '', ...patch,
});
const found = (article: Article, text: string) =>
  findMentionedCharacters(text, articleMatchSources([article])).length === 1;
const ch = (id: string, title: string, position: number, text: string) => ({ id, title, position, text });

describe('название статьи находится в любой форме', () => {
  it.each([
    ['приёмный день', 'Пускали только в приёмные дни.'],
    ['приёмный день', 'До приёмного дня оставалась неделя.'],
    ['кортик', 'На стене висело много кортиков.'],
    ['понятой', 'Позвали понятых.'],
    ['дом', 'Свет горел в доме.'],
    ['папка', 'Пять папок стояли в ряд.'],
    ['синяя папка', 'Без синей папки опись не сходилась.'],
    ['Синяя папка', 'Он искал синюю папку.'],
    ['НИИ', 'Он работал в НИИ.'],
    ['Дело №5', 'Принесли дело №5 и ушли.'],
    ['С++ (язык)', 'Учебник «С++ (язык)» лежал сверху.'],
  ])('«%s» — «%s»', (title, text) => {
    expect(found(a(title), text)).toBe(true);
  });

  it.each([
    ['ключ', 'Болела ключица.'],
    ['дом', 'Пора домой.'],
    ['НИИ', 'Ни слова не сказал.'],
    ['Дело №5', 'Это дело. 5 минут — и всё.'],
    ['', 'Любой текст.'],
    ['   ', 'Любой текст.'],
    ['—', 'Он — сторож.'],
  ])('«%s» не находится в «%s»', (title, text) => {
    expect(found(a(title), text)).toBe(false);
  });

  it('другие названия ищутся по тем же правилам', () => {
    expect(found(a('Синяя папка', { aliases: ['Дело без номера', ' '] }), 'Он вспомнил о деле без номера.')).toBe(true);
  });

  it('пустая статья рядом не мешает искать остальные', () => {
    expect(findMentionedCharacters('Кортик блеснул.', articleMatchSources([a('  '), a('кортик')]))).toEqual(['кортик']);
  });
});

describe('галочка «и со строчной буквы» выключена', () => {
  const strict = (title: string) => a(title, { match_lowercase: false });
  it('«Совет» не путается с «дал совет»', () => {
    expect(found(strict('Совет'), 'Он дал совет.')).toBe(false);
    expect(found(strict('Совет'), 'Решение Совета объявили утром.')).toBe(true);
  });
  it('звания и порядковые слова — не исключение', () => {
    expect(found(strict('Старик'), 'Мимо прошёл старик.')).toBe(false);
    expect(found(strict('Второй отдел'), 'Это уже второй отдел за день.')).toBe(false);
    expect(found(strict('Второй отдел'), 'Его вызвали во Второй отдел.')).toBe(true);
  });
});

describe('articleQuotes: где встречается', () => {
  const folder = a('Синяя папка');
  it('первая фраза главы с найденным словом', () => {
    expect(articleQuotes([ch('c3', 'Опись', 2, 'Утро. Без синей папки опись не сходилась. Вечер. Синяя папка нашлась.')], folder))
      .toEqual([{ id: 'c3', title: 'Опись', position: 2, before: 'Без ', match: 'синей папки', after: ' опись не сходилась.' }]);
  });
  it('главы идут по порядку книги, без упоминаний пропускаются', () => {
    const quotes = articleQuotes([ch('2', 'Б', 1, 'Синяя папка.'), ch('3', 'В', 2, 'Пусто.'), ch('1', 'А', 0, 'Синяя папка?')], folder);
    expect(quotes.map((q) => q.id)).toEqual(['1', '2']);
  });
  it('длинная фраза обрезается до 160 знаков по словам, слово остаётся', () => {
    const long = `${'слово '.repeat(60)}синяя папка ${'конец '.repeat(60)}`;
    const [q] = articleQuotes([ch('1', 'А', 0, long)], folder);
    expect(q.match).toBe('синяя папка');
    expect((q.before + q.match + q.after).length).toBeLessThanOrEqual(160);
    expect(q.before).toMatch(/^…слово /);
    expect(q.after).toMatch(/ конец…$/);
  });
  it('обрезанная после запятой фраза не кончается на «,…»', () => {
    const [q] = articleQuotes([ch('1', 'А', 0, `Синяя папка ${'конец, '.repeat(60)}`)], folder);
    expect(q.after).toMatch(/конец…$/);
  });
  it('пустое название ничего не находит', () => {
    expect(articleQuotes([ch('1', 'А', 0, 'Текст.')], a(' '))).toEqual([]);
  });
});

describe('articleTitleFromSelection: название из выделенного текста', () => {
  const schema = new Schema({
    nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'inline*' }, text: { group: 'inline' }, br: { group: 'inline', inline: true } },
  });
  const docOf = (...paragraphs: string[]) => schema.node('doc', null, paragraphs.map((t) => schema.node('paragraph', null, t ? [schema.text(t)] : [])));
  const whole = (text: string) => articleTitleFromSelection(docOf(text), 1, 1 + text.length);

  it.each([
    [' приёмный день, ', 'Приёмный день'],
    ['«Синяя папка».', 'Синяя папка'],
    ['„совет“…', 'Совет'],
    ['при\u00ADём\u00ADный\u00A0 день', 'Приёмный день'],
    ['дело №5', 'Дело №5'],
    ['С++ (язык)', 'С++ (язык)'],
    ['жар-птица', 'Жар-птица'],
  ])('«%s» — «%s»', (text, title) => {
    expect(whole(text)).toBe(title);
  });

  it.each([['   '], ['«…»'], ['— '], ['а'.repeat(81)]])('«%s» — не название', (text) => {
    expect(whole(text)).toBeNull();
  });

  it('ровно 80 знаков годится, обрамление не в счёт', () => {
    expect(whole(` «${'а'.repeat(80)}» `)).toBe(`А${'а'.repeat(79)}`);
  });

  it('выделение из двух абзацев — не название', () => {
    expect(articleTitleFromSelection(docOf('Синяя', 'папка'), 1, 12)).toBeNull();
  });

  it('перенос строки внутри абзаца не склеивает слова', () => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('синяя'), schema.node('br'), schema.text('папка')])]);
    expect(articleTitleFromSelection(doc, 1, 12)).toBe('Синяя папка');
  });
});

describe('findMentionedArticle: выделенное уже описано', () => {
  const book = [a('Синяя папка', { aliases: ['папка Лунина'] }), a('НИИ')];
  it.each([['Синяя папка'], ['Синей папки'], ['Папку Лунина']])('«%s» — это «Синяя папка»', (phrase) => {
    expect(findMentionedArticle(book, phrase)?.id).toBe('Синяя папка');
  });
  it.each([['Папка'], ['Синяя папка Веры'], ['Ни']])('«%s» — новая статья', (phrase) => {
    expect(findMentionedArticle(book, phrase)).toBeUndefined();
  });
});
