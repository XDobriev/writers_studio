// @vitest-environment jsdom
// DOCX: списки — настоящие списки Word, цвет текста и маркер не теряются.
import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import JSZip from 'jszip';
import { Packer } from 'docx';
import type { Book } from './supabase';
import type { Chapter } from './chapters';
import { buildDocxDocument } from './exportDocx';
import { parseManuscript } from './importManuscript';

const book = { id: 'b1', title: 'Книга', author: 'Автор' } as unknown as Book;

async function build(content: string) {
  const chapter = { id: 'c1', title: 'Глава', content, position: 0 } as unknown as Chapter;
  const docx = await buildDocxDocument(book, [chapter], {
    includeChapterTitles: true, includeTitlePage: false, language: 'ru-RU', includeNotes: false, notes: [], paragraphStyle: 'indent',
  });
  return new Uint8Array(await Packer.toBuffer(docx)).buffer as ArrayBuffer;
}

async function parts(content: string) {
  const zip = await JSZip.loadAsync(await build(content));
  return {
    xml: await zip.file('word/document.xml')!.async('string'),
    numbering: await zip.file('word/numbering.xml')!.async('string'),
  };
}

/** Абзацы документа: [текст, numId, уровень]. */
function listParagraphs(xml: string) {
  return (xml.match(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/g) ?? []).map((p) => ({
    text: (p.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(''),
    num: p.match(/<w:numId w:val="(\d+)"/)?.[1],
    level: p.match(/<w:ilvl w:val="(\d+)"/)?.[1],
  }));
}

describe('DOCX: списки', () => {
  it('пункты нумерует Word, а не текст; вложенность — уровнем', async () => {
    const { xml, numbering } = await parts('<ul><li><p>раз</p><ul><li><p>внутри</p></li></ul></li><li><p>два</p></li></ul>');
    const items = listParagraphs(xml).filter((p) => p.num);
    expect(items.map((p) => [p.text, p.level])).toEqual([['раз', '0'], ['внутри', '1'], ['два', '0']]);
    expect(xml).not.toContain('•');
    expect(numbering).toContain('w:val="bullet"');
  });

  it('каждый нумерованный список начинается заново, со своего номера', async () => {
    const { xml, numbering } = await parts('<ol><li><p>а</p></li></ol><p>между</p><ol start="5"><li><p>б</p></li></ol>');
    const items = listParagraphs(xml).filter((p) => p.num);
    expect(items.map((p) => p.text)).toEqual(['а', 'б']);
    expect(items[0].num).not.toBe(items[1].num);
    expect(numbering).toContain('<w:start w:val="5"/>');
  });
});

describe('DOCX: списки при обратном импорте', () => {
  it('остаются списками', async () => {
    const data = await build('<ul><li><p>раз</p></li><li><p>два</p></li></ul>');
    const { units } = await parseManuscript(data, 'книга.docx');
    expect(units[0].html).toMatch(/<ul>.*раз.*два.*<\/ul>/s);
  });
});

describe('DOCX: цвет и маркер', () => {
  it('цвет текста и заливка выделения попадают в документ', async () => {
    const { xml } = await parts(
      '<p><span style="color: #ef4444">красный</span> и <mark data-color="#fee2e2" style="background-color: #fee2e2; color: inherit">маркер</mark> и <span style="color: rgb(14, 165, 233)">голубой</span></p>',
    );
    expect(xml).toContain('<w:color w:val="ef4444"/>');
    expect(xml).toContain('<w:color w:val="0ea5e9"/>');
    expect(xml).toContain('w:fill="fee2e2"');
  });


  it('выделение без выбранного цвета (==текст== и Ctrl+Shift+H) тоже залито', async () => {
    const { xml } = await parts('<p>и <mark>без цвета</mark></p>');
    expect(xml).toContain('w:fill="ffff00"');
  });
});
