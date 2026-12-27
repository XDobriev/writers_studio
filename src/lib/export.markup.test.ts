// @vitest-environment jsdom
// HTML-файл, печать PDF и EPUB: из главы берётся только разметка редактора, и она доходит целиком.
import { Editor } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import type { Book } from './supabase';
import type { Chapter } from './chapters';
import type { Note } from './notes';
import { editorSchemaExtensions } from './editorSchema';
import { type Appendix, type BuildOpts, buildHtmlDoc } from './export';
import { openPrintPdf } from './exportPdf';
import { buildEpubZip } from './exportEpub';

function editorHtml(source: string): string {
  const editor = new Editor({ extensions: editorSchemaExtensions(), content: source });
  const html = editor.getHTML();
  editor.destroy();
  return html;
}

const FORMATTED = editorHtml(
  '<h1>Крупный заголовок</h1><h3 style="text-align: center">Подзаголовок</h3>'
  + '<p style="text-align: right"><strong>жирный</strong> <em>курсив</em> <u>черта</u> <s>зачёркнуто</s> H<sub>2</sub> x<sup>2</sup></p>'
  + '<p><span style="color: rgb(200, 0, 0)">цветной</span> <mark data-color="#ffee00" style="background-color: #ffee00; color: inherit">залитый</mark></p>'
  + '<p>до сцены</p><p></p><p style="text-align: center">* * *</p><hr><p>после сцены</p>'
  + '<ol start="3"><li><p>третий пункт</p></li></ol><ul><li><p>маркер</p></li></ul>'
  + '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>задача</p></li></ul>'
  + '<blockquote><p>цитата</p></blockquote><pre><code>код</code></pre>'
  + '<p><a href="https://example.com/">ссылка</a><br>вторая строка</p>'
  + '<img src="https://example.com/a.png" alt="рисунок" width="300" height="200">',
);

const FOREIGN = '<style>body{display:none}</style>'
  + '<form action="https://example.com/"><input type="password"><button>Кнопка</button>'
  + '<textarea></textarea><select><option>x</option></select></form>'
  + '<iframe src="https://example.com/"></iframe>'
  + '<p class="cover-img" id="x" onclick="x()" style="position: fixed; inset: 0">чужой абзац</p>';

const book = { id: 'b1', title: 'Книга', author: 'Автор', genre: null, cover: null } as unknown as Book;
const chapter = {
  id: 'c1', book_id: 'b1', title: 'Первая', position: 0, content: FORMATTED + FOREIGN,
} as unknown as Chapter;
const note = { id: 'n1', book_id: 'b1', chapter_id: 'c1', kind: 'idea', text: 'сноска автора', position: 0, custom_label: null } as unknown as Note;
const appendix: Appendix = {
  id: 'characters',
  title: 'Действующие лица',
  entries: [{ title: 'Анна', meta: ['героиня'], paragraphs: [{ text: 'Рыжая' }] }],
};
const common = { includeChapterTitles: true, includeTitlePage: true, language: 'ru', includeNotes: true, notes: [note], appendices: [appendix] };

function htmlFile(): string {
  const images = new Map([['https://example.com/a.png', {
    mime: 'image/png', data: new Uint8Array([1, 2, 3]).buffer, width: 300, height: 200,
  }]]);
  return buildHtmlDoc(book, [chapter], { ...common, paragraphStyle: 'indent', chapterImages: images } as BuildOpts);
}

function printPage(): string {
  const write = vi.fn<(html: string) => void>();
  const popup = { document: { write, close: vi.fn() } } as unknown as Window;
  openPrintPdf(popup, book, [chapter], { ...common, pageSize: 'a5', authorName: 'Автор' });
  return write.mock.calls[0][0];
}

describe.each([
  ['HTML-файл', htmlFile, 'data:image/png;base64,AQID'],
  ['печать PDF', printPage, 'https://example.com/a.png'],
])('%s', (_name, build, imageSrc) => {
  const page = () => new DOMParser().parseFromString(build(), 'text/html');
  const byText = (doc: Document, tag: string, text: string) =>
    [...doc.querySelectorAll<HTMLElement>(tag)].find((el) => el.textContent === text);

  it('сохраняет оформление редактора', () => {
    const doc = page();

    expect(byText(doc, 'h1', 'Крупный заголовок')).toBeDefined();
    expect(byText(doc, 'h3', 'Подзаголовок')?.style.textAlign).toBe('center');
    expect(byText(doc, 'strong', 'жирный')?.closest('p')?.style.textAlign).toBe('right');
    for (const tag of ['em', 'u', 's', 'sub', 'sup', 'br', 'blockquote', 'pre code', 'ul li', 'hr']) {
      expect(doc.querySelector(tag), tag).not.toBeNull();
    }
    expect(byText(doc, 'span', 'цветной')?.style.color).toBe('rgb(200, 0, 0)');
    expect(byText(doc, 'mark', 'залитый')?.style.backgroundColor).toBe('rgb(255, 238, 0)');
    expect(byText(doc, 'p', '* * *')?.style.textAlign).toBe('center');
    expect([...doc.querySelectorAll('p')].some((p) => p.innerHTML === '')).toBe(true);
    expect(doc.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
    const image = doc.querySelector('img[alt="рисунок"]');
    expect(image?.getAttribute('src')).toBe(imageSrc);
    expect(image?.getAttribute('width')).toBe('300');
    // Отметки списка задач в книге не нужны, текст пункта остаётся.
    expect(doc.body.textContent).toContain('задача');
    expect(doc.querySelector('input, label')).toBeNull();
  });

  it('широкая картинка и длинное слово не обрезаются краем страницы', () => {
    const css = page().querySelector('style')!.textContent!;
    expect(css).toMatch(/(^|\s)img ?\{[^}]*max-width: ?100%/);
    expect(css).toMatch(/(^|\s)body ?\{[^}]*overflow-wrap: ?break-word/);
    expect(css).toMatch(/(^|\s)pre ?\{ ?white-space: ?pre-wrap/);
  });

  it('сохраняет заголовок главы, примечания и приложения', () => {
    const doc = page();

    expect(doc.querySelector('h2.chapter-title')?.textContent).toBe('Первая');
    expect(doc.querySelector('.chapter-notes')?.textContent).toContain('сноска автора');
    expect(doc.querySelector('.appendix .appendix-entry h3')?.textContent).toBe('Анна');
    expect(doc.querySelector('.appendix-meta')?.textContent).toBe('героиня');
  });

  it('не переносит в файл разметку вне редактора', () => {
    const doc = page();

    expect(doc.querySelector('body style, form, input, button, textarea, select, iframe, [onclick], #x')).toBeNull();
    const foreign = byText(doc, 'p', 'чужой абзац');
    expect(foreign?.classList.contains('cover-img')).toBe(false);
    expect(foreign?.getAttribute('style')).toBeFalsy();
  });
});

describe('EPUB', () => {
  // Глава в EPUB — XHTML: разбираем строгим XML-парсером, как читалка.
  async function chapterDoc(content = chapter.content): Promise<Document> {
    const images = new Map([['https://example.com/a.png', {
      mime: 'image/png', ext: 'png', data: new Uint8Array([1, 2, 3]).buffer, width: 300, height: 200,
    }]]);
    const zip = buildEpubZip(book, [{ ...chapter, content }], { ...common, paragraphStyle: 'indent', chapterImages: images } as BuildOpts);
    const xml = await zip.file('OEBPS/ch001.xhtml')!.async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xhtml+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    return doc;
  }

  it('сохраняет оформление редактора', async () => {
    const doc = await chapterDoc();

    // Заголовки текста опускаются ниже заголовка главы.
    expect([...doc.querySelectorAll('h3')].map((h) => h.textContent)).toContain('Крупный заголовок');
    for (const tag of ['strong', 'em', 'u', 's', 'sub', 'sup', 'br', 'blockquote', 'pre code', 'ul li', 'hr', 'mark']) {
      expect(doc.querySelector(tag), tag).not.toBeNull();
    }
    expect(doc.querySelector('span')?.getAttribute('style')).toContain('color');
    expect(doc.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('images/ch-1.png');
    expect(doc.body.textContent).toContain('задача');
    expect(doc.querySelector('input, label')).toBeNull();
  });

  it('не переносит в файл разметку вне редактора', async () => {
    const doc = await chapterDoc();

    expect(doc.querySelector('body style, form, input, button, textarea, select, option, iframe, [onclick], #x')).toBeNull();
    const foreign = [...doc.querySelectorAll('p')].find((p) => p.textContent === 'чужой абзац');
    expect(foreign?.classList.contains('cover-img')).toBe(false);
    expect(foreign?.getAttribute('style')).toBeFalsy();
  });

  it('убирает красную строку только у первого абзаца главы', async () => {
    const doc = await chapterDoc('<h2>Сцена</h2><p>первый</p><p>второй</p>');

    expect([...doc.querySelectorAll('section > p')].map((p) => p.getAttribute('class'))).toEqual(['no-indent', null]);
  });

  // Пробел, «|» и одиночный «%» в адресе epubcheck не принимает.
  it('кодирует в адресах недопустимые знаки', async () => {
    const doc = await chapterDoc('<p>'
      + '<a href="mailto:a b@example.com">1</a><a href="tel:+7 999 000">2</a>'
      + '<a href="https://example.com/100%">3</a><a href="https://example.com/a|b">4</a>'
      + '<a href="https://example.com/%D0%B0">5</a><a href="https://example.com/?q=[x]#f#g">6</a></p>');

    expect([...doc.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'mailto:a%20b@example.com', 'tel:+7%20999%20000', 'https://example.com/100%25',
      'https://example.com/a%7Cb', 'https://example.com/%D0%B0', 'https://example.com/?q=%5Bx%5D#f%23g',
    ]);
  });

  // Ссылка без адреса сайта указывает внутрь файла книги, и epubcheck отклоняет её.
  it('оставляет ссылками только внешние адреса', async () => {
    const link = (href: string, text: string) => `<a href="${href}">${text}</a>`;
    const doc = await chapterDoc('<p>'
      + link('/books', 'относительная') + link('#glava', 'якорь') + link('www.example.com', 'без схемы')
      + link('https://exa mple.com/', 'пробел в домене') + link('https://example.com/a b', 'пробел в пути')
      + link('mailto:a@example.com', 'почта') + '</p>');

    expect([...doc.querySelectorAll('a')].map((a) => a.getAttribute('href')))
      .toEqual(['https://example.com/a%20b', 'mailto:a@example.com']);
    expect(doc.body.textContent).toContain('относительнаяякорьбез схемыпробел в домене');
  });
});
