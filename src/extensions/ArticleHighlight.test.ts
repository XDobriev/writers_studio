// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { findArticleDecorations } from './ArticleHighlight';
import { collectExclusions } from './Hyphenation';
import type { Article } from '../lib/encyclopedia';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { group: 'block', content: 'text*' },
    text: { inline: true },
  },
});
const doc = (...paragraphs: string[]) =>
  schema.nodes.doc.create({}, paragraphs.map((t) => schema.nodes.paragraph.create({}, schema.text(t))));
const article = (id: string, title: string, patch: Partial<Article> = {}) =>
  ({ id, title, aliases: [], match_lowercase: true, ...patch }) as unknown as Article;
const folder = article('folder', 'Синяя папка');

const decos = (d: ReturnType<typeof doc>, list: Article[], taken: { from: number; to: number }[] = []) =>
  findArticleDecorations(d, list, taken).find().map((x) => {
    const { attrs } = (x as unknown as { type: { attrs: Record<string, string> } }).type;
    return { id: attrs['data-enc-id'], cls: attrs.class, text: d.textBetween(x.from, x.to) };
  });

describe('findArticleDecorations', () => {
  it('первое упоминание в главе подчёркнуто, остальные — своим классом', () => {
    expect(decos(doc('На столе синяя папка.', 'Без синей папки никак.'), [folder])).toEqual([
      { id: 'folder', cls: 'enc-mention-first', text: 'синяя папка' },
      { id: 'folder', cls: 'enc-mention', text: 'синей папки' },
    ]);
  });

  it('герой и место побеждают: занятое не подсвечено, первым становится следующее', () => {
    const d = doc('Совет ждал.', 'Совет решил.');
    expect(decos(d, [article('s', 'Совет')], [{ from: 1, to: 6 }])).toEqual([
      { id: 's', cls: 'enc-mention-first', text: 'Совет' },
    ]);
  });

  it('пересечение хотя бы на букву — уже занято, соседство — нет', () => {
    const d = doc('Дом Веры стоял.');
    const home = [article('h', 'Дом Веры')];
    expect(decos(d, home, [{ from: 5, to: 9 }])).toEqual([]);
    expect(decos(d, home, [{ from: 9, to: 12 }])).toHaveLength(1);
  });

  it('без статей и без совпадений подсветки нет', () => {
    expect(decos(doc('Синяя папка'), [])).toEqual([]);
    expect(decos(doc('Просто текст.'), [folder])).toEqual([]);
  });
});

it('найденное слово не разрывается мягкими переносами', () => {
  expect(collectExclusions(doc('Синяя папка'), undefined, { getArticles: () => [folder] })).toEqual([{ from: 1, to: 12 }]);
});
