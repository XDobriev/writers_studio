import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_TABLES, ARCHIVE_VERSION, archiveFields, fitToPlan, imageSources, isArchiveImage, parseArchive, readBook, replaceImages,
  withNewIds, writeArchive, type ArchiveRow, type ArchiveRows, type ArchiveTable, type BookArchive,
} from './bookArchive';

const limits = (maxCharacters: number, maxTimelineEvents: number, maxArticles = Infinity) => ({ maxBooks: 1, maxCharacters, maxTimelineEvents, maxArticles, canExportRich: false });
const FREE = limits(3, 10);
const PRO = limits(Infinity, Infinity);

const book = readBook({ title: 'Равновесие', cover: '#7c1d1d', genres: ['Фэнтези'] });
const archive = (rows: Partial<Record<ArchiveTable, Record<string, unknown>[]>>): BookArchive =>
  parseArchive(writeArchive({ book, rows: { ...Object.fromEntries(ARCHIVE_TABLES.map((t) => [t, []])), ...rows } as ArchiveRows }, new Date(0)));
const hero = (id: string) => ({ id, name: `Герой ${id}` });

/** Колонки таблицы из типов базы. */
function columns(table: string): string[] {
  const types = readFileSync(resolve(process.cwd(), 'src/lib/database.types.ts'), 'utf8').replaceAll('\r\n', '\n');
  const row = types.match(new RegExp(`\\n      ${table}: \\{\\n        Row: \\{\\n([\\s\\S]*?)\\n        \\}`))![1];
  return Array.from(row.matchAll(/^ {10}(\w+):/gm), (m) => m[1]);
}

describe('формат архива', () => {
  it('в архив попадает каждая колонка книги, кроме служебных', () => {
    const service = ['id', 'book_id', 'user_id', 'created_at', 'updated_at', 'position'];
    for (const table of ARCHIVE_TABLES) {
      const saved = Object.keys(archiveFields(table));
      expect(columns(table).filter((c) => !service.includes(c) && !saved.includes(c)), table).toEqual([]);
      expect(saved.filter((c) => !columns(table).includes(c)), table).toEqual([]);
    }
    // Осознанно не входят: серия, публичная ссылка, счётчики и признак учебной книги.
    expect(columns('books').filter((c) => !(c in book)).sort()).toEqual([
      'created_at', 'id', 'imported_words', 'is_sample', 'series_id', 'series_order', 'share_token', 'updated_at', 'user_id', 'words',
    ]);
  });

  it('каждая таблица с book_id либо в архиве, либо названа здесь', () => {
    const types = readFileSync(resolve(process.cwd(), 'src/lib/database.types.ts'), 'utf8').replaceAll('\r\n', '\n');
    const tables = types.slice(types.indexOf('    Tables: {'), types.indexOf('    Views: {'));
    const withBook = Array.from(tables.matchAll(/\n {6}(\w+): \{\n {8}Row: \{\n([\s\S]*?)\n {8}\}/g))
      .filter((m) => m[2].includes(' book_id:')).map((m) => m[1]);
    const left = withBook.filter((t) => !(ARCHIVE_TABLES as string[]).includes(t)).sort();
    // Соавторы, скрытый «Замысел», прежние связи без интерфейса, статистика.
    expect(left).toEqual(['book_collaborators', 'book_plans', 'character_relations', 'writing_daily_progress', 'writing_snapshots']);
  });

  it('чужой и испорченный файл называет по-человечески', () => {
    expect(() => parseArchive('{')).toThrow('Архив повреждён');
    expect(() => parseArchive('{"format":"other"}')).toThrow('не архив книги');
    expect(() => parseArchive('[]')).toThrow('не архив книги');
    const good = JSON.parse(writeArchive(archive({}), new Date(0)));
    expect(() => parseArchive(JSON.stringify({ ...good, version: ARCHIVE_VERSION + 1 }))).toThrow('более новой версии');
    expect(() => parseArchive(JSON.stringify({ ...good, chapters: 'нет' }))).toThrow('Архив повреждён');
    expect(() => parseArchive(JSON.stringify({ ...good, chapters: [null] }))).toThrow('Архив повреждён');
  });

  it('незнакомые значения заменяет, чужие поля и повторы отбрасывает', () => {
    const { rows } = archive({
      chapters: [{ id: 'c', title: 'Г', status: 'взлом', words: -5, user_id: 'чужой', content: 'а\0б' }, { id: 'c', title: 'Повтор' }],
      notes: [{ id: 'n', kind: 'x', text: 'т', chapter_id: 'нет такой', created_at: 'вчера' }],
      character_relationships: [{ id: 'r', char_a_id: 'нет', char_b_id: 'нет' }],
    });
    expect(rows.chapters).toEqual([{ id: 'c', title: 'Г', status: 'draft', words: 0, content: 'аб', synopsis: '' }]);
    expect(rows.notes[0]).toMatchObject({ kind: 'idea', chapter_id: null });
    expect(Number.isNaN(Date.parse(rows.notes[0].created_at as string))).toBe(false);
    expect(rows.character_relationships).toEqual([]);
  });

  it('на Free остаются первые статьи энциклопедии, архив без них читается как прежде', () => {
    const full = archive({ encyclopedia_articles: Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, title: `Статья ${i}` })) });
    const { rows } = fitToPlan(full, limits(3, 10, 10));
    expect(rows.encyclopedia_articles.map((r) => r.id)).toEqual(Array.from({ length: 10 }, (_, i) => `a${i}`));
    expect(fitToPlan(full, limits(3, 10, 12))).toBe(full);
    expect(archive({ chapters: [{ id: 'c' }] }).rows.encyclopedia_articles).toEqual([]);
  });

  it('на Free остаются первые герои и события, а отношения снятых героев уходят', () => {
    const full = archive({
      chapters: [{ id: 'c' }],
      characters: ['1', '2', '3', '4'].map(hero),
      character_relationships: [{ id: 'keep', char_a_id: '1', char_b_id: '2' }, { id: 'drop', char_a_id: '1', char_b_id: '4' }],
      character_relationship_events: [{ id: 'e1', relationship_id: 'keep', chapter_id: 'c' }, { id: 'e2', relationship_id: 'drop', chapter_id: 'c' }],
      chapter_characters: [{ id: 'l', chapter_id: 'c', character_id: '4' }],
      timeline_events: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, ...(i === 1 && { character_ids: ['4', '1'], location_id: 'нет такого' }) })),
      notes: [{ id: 'n', text: 'цела' }],
    });
    const { rows } = fitToPlan(full, FREE);
    expect(rows.characters.map((c) => c.id)).toEqual(['1', '2', '3']);
    expect(rows.timeline_events).toHaveLength(10);
    // Снятый герой уходит и из события; в архивах до F-18 этих полей нет.
    expect(rows.timeline_events[1]).toMatchObject({ character_ids: ['1'], location_id: null });
    expect(rows.timeline_events[0]).toMatchObject({ character_ids: [], location_id: null });
    expect(rows.character_relationships.map((r) => r.id)).toEqual(['keep']);
    expect(rows.character_relationship_events.map((r) => r.id)).toEqual(['e1']);
    expect(rows.chapter_characters).toEqual([]);
    expect(rows.notes).toHaveLength(1);
    expect(fitToPlan(full, PRO)).toBe(full);
  });

  it('новые id: ссылки ведут на новые строки, подписи сторон не меняются местами между героями', () => {
    const { rows } = archive({
      chapters: [{ id: 'c' }],
      characters: [hero('a'), hero('b')],
      character_relationships: [{ id: 'r', char_a_id: 'a', char_b_id: 'b', label_a: 'друг а', label_b: 'враг б' }],
      character_relationship_events: [{ id: 'e', relationship_id: 'r', chapter_id: 'c', label_a: 'было а', label_b: 'было б' }],
    });
    // Убывающие id: у героя «a» новый id больше, чем у «b», и пара переворачивается.
    let n = 99;
    const next = withNewIds(rows, () => String(n--));
    const byName = (name: string) => next.characters.find((c) => c.name === name)!.id;
    const rel = next.character_relationships[0] as ArchiveRow & { char_a_id: string; char_b_id: string };
    expect(rel.char_a_id < rel.char_b_id).toBe(true);
    const side = (row: ArchiveRow, name: string) => (rel.char_a_id === byName(name) ? row.label_a : row.label_b);
    expect([side(rel, 'Герой a'), side(rel, 'Герой b')]).toEqual(['друг а', 'враг б']);
    const event = next.character_relationship_events[0];
    expect([side(event, 'Герой a'), side(event, 'Герой b')]).toEqual(['было а', 'было б']);
    expect(event.relationship_id).toBe(rel.id);
    expect(event.chapter_id).toBe(next.chapters[0].id);
  });

  it('картинки в тексте: адреса меняются, ненайденная убирается', () => {
    const html = '<p>а</p><img src="https://x.test/1.webp?a=1&amp;b=2" alt="Карта"><img alt="" src="images/2.png"><p>б</p>';
    expect(imageSources(html)).toEqual(['https://x.test/1.webp?a=1&b=2', 'images/2.png']);
    expect(replaceImages(html, (src) => (src.startsWith('http') ? 'images/1.webp' : src)))
      .toBe('<p>а</p><img src="images/1.webp" alt="Карта"><img alt="" src="images/2.png"><p>б</p>');
    expect(replaceImages(html, (src) => (isArchiveImage(src) ? null : src)))
      .toBe('<p>а</p><img src="https://x.test/1.webp?a=1&amp;b=2" alt="Карта"><p>б</p>');
    expect(isArchiveImage('images/../secret')).toBe(false);
  });
});
