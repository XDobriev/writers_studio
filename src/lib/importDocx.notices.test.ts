// @vitest-environment jsdom
// Что в DOCX переносится не как в Word, автор должен узнать до создания книги.
import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, InsertedTextRun, DeletedTextRun, FootnoteReferenceRun, CommentRangeStart, CommentRangeEnd, CommentReference } from 'docx';
import { parseManuscript } from './importManuscript';

const pack = async (doc: Document) => new Uint8Array(await Packer.toBuffer(doc)).buffer as ArrayBuffer;
const text = (t: string) => new Paragraph({ children: [new TextRun(t)] });
const change = { author: 'Редактор', date: '2026-01-01T00:00:00Z' };

describe('parseManuscript: предупреждения о DOCX', () => {
  it('таблицы, правки, сноски и комментарии названы', async () => {
    const data = await pack(new Document({
      footnotes: { 1: { children: [text('Пояснение')] } },
      comments: { children: [{ id: 0, author: 'Редактор', date: new Date(), children: [text('проверить')] }] },
      sections: [{ children: [
        new Paragraph({ children: [
          new TextRun('Начало'),
          new InsertedTextRun({ ...change, id: 1, text: ' вставка' }),
          new DeletedTextRun({ ...change, id: 2, text: ' удалено' }),
          new FootnoteReferenceRun(1),
        ] }),
        new Paragraph({ children: [new CommentRangeStart(0), new TextRun('спорное'), new CommentRangeEnd(0), new TextRun({ children: [new CommentReference(0)] })] }),
        new Table({ rows: [new TableRow({ children: [new TableCell({ children: [text('ячейка')] })] })] }),
      ] }],
    }));

    const { notices } = await parseManuscript(data, 'книга.docx');
    const all = notices.join('\n');
    expect(all).toContain('Таблицы');
    expect(all).toContain('Правки');
    expect(all).toContain('Сноски');
    expect(all).toContain('Комментарии');
  });

  it('обычный документ — без предупреждений', async () => {
    const data = await pack(new Document({ sections: [{ children: [text('Просто абзац.')] }] }));
    expect((await parseManuscript(data, 'книга.docx')).notices).toEqual([]);
  });

  it('служебное имя из Word не становится автором книги, настоящее остаётся', async () => {
    const author = async (creator?: string) =>
      (await parseManuscript(await pack(new Document({ creator, sections: [{ children: [text('Просто абзац.')] }] })), 'книга.docx')).author;
    expect(await author()).toBeNull();
    expect(await author('Microsoft Office User')).toBeNull();
    expect(await author('Пользователь Windows')).toBeNull();
    expect(await author('Анна Пользователева')).toBe('Анна Пользователева');
  });

  it('у TXT предупреждений нет', async () => {
    const data = new TextEncoder().encode('Просто абзац.').slice().buffer as ArrayBuffer;
    expect((await parseManuscript(data, 'книга.txt')).notices).toEqual([]);
  });
});
