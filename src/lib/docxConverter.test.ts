// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';

// Публичной странице клиент базы не нужен.
vi.mock('./supabase', () => { throw new Error('модуль загрузил клиент Supabase'); });

import { readCover, readDocxBook } from './docxConverter';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const WEBP = new TextEncoder().encode('RIFF1234WEBPVP8 xxxx');
const text = (t: string) => new Paragraph({ children: [new TextRun(t)] });
const heading = (t: string) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)] });
const picture = (data: Uint8Array) => new Paragraph({ children: [new ImageRun({ type: 'png', data, transformation: { width: 10, height: 10 } })] });

async function docx(children: Paragraph[], name = 'Роман.docx') {
  const buffer = await Packer.toBuffer(new Document({ title: 'Северный архив', creator: 'Анна Корвин', sections: [{ children }] }));
  return new File([new Uint8Array(buffer)], name);
}
const novel = (image: Uint8Array = PNG) => docx([
  heading('Глава 1. Город'), text('Первый текст.'), picture(image),
  heading('Глава 2. Письмо'), text('Второй текст.'),
]);
const xml = async (blob: Blob) => {
  const doc = new DOMParser().parseFromString(await blob.text(), 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
};
const unzip = async (blob: Blob) => JSZip.loadAsync(await blob.arrayBuffer());

let revoked: string[];
beforeEach(() => {
  let n = 0;
  revoked = [];
  URL.createObjectURL = () => `blob:test/${++n}`;
  URL.revokeObjectURL = (url) => { revoked.push(url); };
});
afterEach(() => vi.unstubAllGlobals());

describe('чтение DOCX для конвертера', () => {
  it('берёт из файла название, автора и главы, картинку показывает из памяти', async () => {
    const book = await readDocxBook(await novel());
    expect([book.title, book.author]).toEqual(['Северный архив', 'Анна Корвин']);
    expect(book.chapters.map((c) => c.title)).toEqual(['Глава 1. Город', 'Глава 2. Письмо']);
    expect(book.mode).toBe('headings');
    expect(book.chapters[0].preview).toContain('src="blob:test/1"');
    expect(book.chapters[0].chars).toBeGreaterThan(0);
    book.release();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('пункт списка из одной картинки остаётся в книге', async () => {
    const book = await readDocxBook(await docx([
      heading('Глава 1'), text('Текст.'),
      new Paragraph({ bullet: { level: 0 }, children: [new TextRun('Пункт')] }),
      new Paragraph({ bullet: { level: 0 }, children: [new ImageRun({ type: 'png', data: PNG, transformation: { width: 10, height: 10 } })] }),
    ]));
    expect(book.chapters[0].preview).toContain('src="blob:test/1"');
    const { blob, lostImages } = await book.build('fb2', { title: 'Архив', author: '', chapters: book.chapters });
    expect(lostImages).toBe(0);
    expect((await xml(blob)).querySelectorAll('binary')).toHaveLength(1);
  });

  it('делит заново другим способом', async () => {
    const book = await readDocxBook(await novel());
    expect(book.modes).toEqual(['headings', 'pattern', 'single']);
    expect(book.split('single')).toHaveLength(1);
  });

  it.each([
    ['Роман.txt', 'нужен файл Word'],
    ['Роман.epub', 'нужен файл Word'],
    ['Роман.doc', 'сохраните как .docx'],
  ])('%s: объясняет, что делать', async (name, message) => {
    await expect(readDocxBook(new File(['текст'], name))).rejects.toThrow(message);
  });
});

describe('сборка файлов', () => {
  it('FB2: название, автор, главы, картинка и обложка', async () => {
    const book = await readDocxBook(await novel());
    const cover = await readCover(new File([PNG], 'обложка.png'));
    const file = await book.build('fb2', { title: 'Архив', author: 'А. Корвин', chapters: book.chapters, cover });
    const doc = await xml(file.blob);
    expect(file.name).toBe('архив.fb2');
    // С типом XML Android сохраняет «архив.fb2.xml».
    expect(file.blob.type).toBe('application/octet-stream');
    expect(file.lostImages).toBe(0);
    expect(doc.querySelector('book-title')?.textContent).toBe('Архив');
    expect(doc.querySelector('title-info > author')?.textContent).toContain('Корвин');
    expect([...doc.querySelectorAll('section > title')].map((t) => t.textContent)).toEqual(['Глава 1. Город', 'Глава 2. Письмо']);
    expect(doc.querySelectorAll('binary')).toHaveLength(2);
  });

  it('EPUB: обложка, главы и картинка внутри, служебных адресов нет', async () => {
    const book = await readDocxBook(await novel());
    const cover = await readCover(new File([PNG], 'обложка.png'));
    const { blob, name } = await book.build('epub', { title: 'Архив', author: '', chapters: book.chapters, cover });
    const zip = await unzip(blob);
    expect(name).toBe('архив.epub');
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['OEBPS/images/cover.png', 'OEBPS/images/ch-1.png', 'OEBPS/ch001.xhtml', 'OEBPS/ch002.xhtml']));
    for (const path of Object.keys(zip.files).filter((f) => /\.(xhtml|opf|ncx)$/.test(f))) {
      expect(await zip.files[path].async('string'), path).not.toMatch(/file\.local|blob:/);
    }
  });

  it('повторная сборка сохраняет id: читалка обновит книгу, а не добавит вторую', async () => {
    const book = await readDocxBook(await novel());
    const data = { title: 'Архив', author: '', chapters: book.chapters };
    const ids = await Promise.all([1, 2].map(async () => (await xml((await book.build('fb2', data)).blob)).querySelector('document-info > id')?.textContent));
    expect(ids[0]).toBeTruthy();
    expect(ids[0]).toBe(ids[1]);
  });

  it('пустое название и знаки разметки не ломают файл', async () => {
    const book = await readDocxBook(await novel());
    const build = (title: string, author: string) => book.build('fb2', { title, author, chapters: book.chapters });
    const empty = await build('  ', '');
    expect(empty.name).toBe('без-названия.fb2');
    expect((await xml(empty.blob)).querySelector('book-title')?.textContent).toBe('Без названия');
    expect((await xml((await build('Он & <она>', 'А & Б')).blob)).querySelector('book-title')?.textContent).toBe('Он & <она>');
  });

  it('WebP перекодируется, а нечитаемая картинка не роняет сборку и посчитана', async () => {
    const book = await readDocxBook(await novel(WEBP));
    const data = { title: 'Архив', author: '', chapters: book.chapters };
    // Браузер не смог прочитать картинку.
    const lost = await book.build('fb2', data);
    expect(lost.lostImages).toBe(1);
    expect((await xml(lost.blob)).querySelectorAll('binary')).toHaveLength(0);

    vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10, close: () => {} }));
    const context = { fillRect() {}, drawImage() {}, fillStyle: '' };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })));
    const fresh = await readDocxBook(await novel(WEBP));
    const saved = await fresh.build('fb2', { ...data, chapters: fresh.chapters });
    expect(saved.lostImages).toBe(0);
    expect((await xml(saved.blob)).querySelector('binary')?.getAttribute('content-type')).toBe('image/jpeg');
    getContext.mockRestore();
    toBlob.mockRestore();
  });

  it('картинка неизвестного вида: в предпросмотре подпись, адреса наружу нет', async () => {
    const book = await readDocxBook(await novel(new TextEncoder().encode('EMF или что-то ещё')));
    expect(book.chapters[0].preview).toContain('Картинка не прочитана');
    expect(book.chapters[0].preview).not.toContain('file.local');
  });
});

it('обложка не картинкой: понятная причина', async () => {
  await expect(readCover(new File(['текст'], 'обложка.jpg'))).rejects.toThrow('JPEG, PNG или WebP');
});
