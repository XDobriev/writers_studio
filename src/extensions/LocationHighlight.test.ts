// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { findLocationDecorations } from './LocationHighlight';
import type { Location } from '../lib/locations';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { group: 'block', content: 'text*' },
    text: { inline: true },
  },
});
const doc = (...paragraphs: string[]) =>
  schema.nodes.doc.create({}, paragraphs.map((t) => schema.nodes.paragraph.create({}, schema.text(t))));

const place = (id: string, name: string) => ({ id, name, type: 'city', role: '', description: '' }) as unknown as Location;
const places = [place('peak', 'Северный перевал'), place('city', 'Ривенделл')];

const decos = (d: ReturnType<typeof doc>, list = places) =>
  findLocationDecorations(d, list).find().map((x) => ({ id: (x as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-loc-id'], cls: (x as unknown as { type: { attrs: Record<string, string> } }).type.attrs.class }));

describe('findLocationDecorations', () => {
  it('подсвечивает место в любом падеже, первое упоминание отдельным классом', () => {
    const result = decos(doc('Они шли в Ривенделл.', 'Потом вернулись из Ривенделла.'));
    expect(result).toEqual([
      { id: 'city', cls: 'loc-mention-first' },
      { id: 'city', cls: 'loc-mention' },
    ]);
  });

  it('не подсвечивает отдельное слово из названия', () => {
    expect(decos(doc('Дул северный ветер у перевала.'))).toEqual([]);
  });

  it('пустой список мест и текст без мест ничего не подсвечивают', () => {
    expect(decos(doc('Ривенделл'), [])).toEqual([]);
    expect(decos(doc('Просто текст.'))).toEqual([]);
  });
});
