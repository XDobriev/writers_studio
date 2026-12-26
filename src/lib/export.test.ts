// @vitest-environment jsdom
import { vi, describe, it, expect } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import JSZip from 'jszip';
import { Packer } from 'docx';
import type { Book } from './supabase';
import type { Chapter } from './chapters';
import type { Character } from './characters';
import type { Location } from './locations';
import type { Note } from './notes';
import {
  type BuildOpts,
  type ChapterImage,
  buildCharactersAppendix,
  buildLocationsAppendix,
  buildHtmlDoc,
  buildMarkdownDoc,
  buildMarkdownZip,
  fetchCoverData,
  hasChapterImages,
  buildTextDoc,
  sniffImageMime,
} from './export';
import { buildFb2Doc, fb2Genres } from './exportFb2';
import { buildEpubZip } from './exportEpub';
import { buildDocxDocument } from './exportDocx';
import { openPrintPdf } from './exportPdf';

const book: Book = {
  id: '3f1d2c4b-1111-4222-8333-444455556666',
  user_id: 'u1',
  imported_words: 0, is_sample: false,
  title: 'Тестовая книга & «кавычки»',
  author: 'Иван Петров',
  cover: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  daily_goal: 0,
  genre: null,
  genres: ['Фэнтези', 'Детектив', 'Своё'],
  goal: 0,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  share_token: null,
  words: 0,
};

// Всё, что реально выдаёт TipTap и ломало экспорт: &nbsp;, <br>, <hr>, код-блок,
// два абзаца в пункте списка, вложенный список, task list, sub/sup, h1 в тексте.
const NASTY = [
  '<p>Первый&nbsp;абзац с <strong>жирным</strong> и <em>курсивом</em>, H<sub>2</sub>O, x<sup>2</sup>, <u>подчёркнутое</u>.</p>',
  '<p>Строка стиха один<br>Строка стиха два</p>',
  '<hr>',
  '<pre><code>письмо внутри кода\nвторая строка</code></pre>',
  '<ul><li><p>пункт один</p><p>второй абзац пункта</p><ul><li><p>вложенный пункт</p></li></ul></li><li><p>пункт два</p></li></ul>',
  '<ol start="3"><li><p>третий</p></li></ol>',
  '<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>задача</p></div></li></ul>',
  '<h1>Заголовок в тексте</h1>',
  '<blockquote><p>цитата</p><blockquote><p>цитата в цитате</p></blockquote></blockquote>',
  '<p></p>',
  '<p>Ссылка <a href="https://example.com/?a=1&amp;b=2">сайт</a> и голый текст</p>',
].join('');

function chapter(id: string, title: string, content: string, position: number): Chapter {
  return {
    id, book_id: book.id, user_id: 'u1', title, content, position, words: 10, status: 'draft',
    synopsis: '', created_at: `2026-01-0${position + 1}T00:00:00Z`, updated_at: '2026-01-01T00:00:00Z',
  };
}

const chapters = [chapter('c1', 'Глава 1 <первая>', NASTY, 0), chapter('c2', 'Глава 2', '<p>Короткая</p>', 1)];

const note = (id: string, chapterId: string | null, text: string): Note => ({
  id, book_id: book.id, user_id: 'u1', chapter_id: chapterId, kind: 'idea', text, position: 0,
  custom_color: null, custom_label: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
});

const characters = [{
  id: 'ch1', book_id: book.id, user_id: 'u1', name: 'Анна', role: 'protagonist', age: 23, aliases: ['Аня'],
  quote: 'Не сдавайся', appearance: 'Рыжая', personality: 'Упрямая', backstory: 'СПОЙЛЕР', interior_life: '',
  exterior_life: '', gap: '', notes: 'рабочая заметка', position: 0, avatar_url: null,
  created_at: '', updated_at: '',
}] as Character[];

const locations = [{
  id: 'l1', book_id: book.id, user_id: 'u1', name: 'Северный город', type: 'city', role: 'столица',
  description: 'Холодно', position: 0, size: 1, x: null, y: null, created_at: '', updated_at: '',
}] as Location[];

const appendices = [buildCharactersAppendix(characters)!, buildLocationsAppendix(locations)!];

const opts: BuildOpts = {
  includeChapterTitles: true,
  includeTitlePage: true,
  language: 'ru-RU',
  includeNotes: true,
  notes: [note('n1', 'c1', 'Примечание к главе'), note('n2', null, 'Общая заметка')],
  paragraphStyle: 'indent',
  appendices,
  series: { name: 'Сага', number: 2 },
};

function parseXml(s: string, type: DOMParserSupportedType = 'application/xml') {
  const doc = new DOMParser().parseFromString(s, type);
  const err = doc.getElementsByTagName('parsererror')[0];
  return { doc, error: err?.textContent ?? null };
}

describe('EPUB', () => {
  it('каждый XHTML-файл парсится как application/xhtml+xml без parsererror', async () => {
    const zip = buildEpubZip(book, chapters, opts);
    const names = Object.keys(zip.files).filter((n) => n.endsWith('.xhtml') || n.endsWith('.opf') || n.endsWith('.ncx'));
    expect(names).toContain('OEBPS/ch001.xhtml');
    expect(names).toContain('OEBPS/appendix-characters.xhtml');
    for (const name of names) {
      const text = await zip.file(name)!.async('string');
      const { error } = parseXml(text, name.endsWith('.xhtml') ? 'application/xhtml+xml' : 'application/xml');
      expect(error, `${name}: ${error}`).toBeNull();
    }
  });

  it('глава без &nbsp;-сущностей, без чекбоксов, текст кода и списков сохранён', async () => {
    const ch = await buildEpubZip(book, chapters, opts).file('OEBPS/ch001.xhtml')!.async('string');
    expect(ch).not.toContain('&nbsp;');
    expect(ch).toContain('Первый\u00A0абзац');
    expect(ch).toContain('<br/>');
    expect(ch).toContain('<hr/>');
    expect(ch).not.toContain('<input');
    expect(ch).toContain('письмо внутри кода');
    expect(ch).toContain('второй абзац пункта');
    expect(ch).not.toMatch(/<h1/);
    expect(ch).toContain('Примечание к главе');
  });

  it('стабильный identifier от book.id, серия и mimetype первым без сжатия', async () => {
    const zip = buildEpubZip(book, chapters, opts);
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    expect(opf).toContain(`urn:uuid:${book.id}`);
    expect(opf).toContain('belongs-to-collection');
    expect(Object.keys(zip.files)[0]).toBe('mimetype');
    const nav = await zip.file('OEBPS/nav.xhtml')!.async('string');
    expect(nav).toContain('Действующие лица');
    expect(nav).toContain('Локации');
  });

  it('оглавление EPUB держит порядок переданных глав (восстановленная глава остаётся перед Эпилогом)', async () => {
    const restoredOrder = [
      chapter('c1', 'Глава 1', '<p>Один</p>', 0),
      chapter('c2', 'Глава 2', '<p>Два</p>', 1),
      chapter('c3', 'Глава 3', '<p>Три</p>', 2),
      chapter('c4', 'Глава 4', '<p>Четыре</p>', 3),
      chapter('ep', 'Эпилог', '<p>Финал</p>', 4),
    ];
    const nav = await buildEpubZip(book, restoredOrder, opts).file('OEBPS/nav.xhtml')!.async('string');
    const positions = ['Глава 1', 'Глава 2', 'Глава 3', 'Глава 4', 'Эпилог'].map((t) => nav.indexOf(t));
    expect(positions.every((p) => p !== -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('dcterms:modified — момент сборки: две выгрузки за минуту различаются, identifier тот же', async () => {
    const opfAt = async (moment: string) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(moment));
      try {
        return await buildEpubZip(book, chapters, opts).file('OEBPS/content.opf')!.async('string');
      } finally {
        vi.useRealTimers();
      }
    };
    const first = await opfAt('2026-12-15T10:20:30.456Z');
    const second = await opfAt('2026-12-15T10:21:30.456Z');
    expect(first).toContain('<meta property="dcterms:modified">2026-12-15T10:20:30Z</meta>');
    expect(second).toContain('<meta property="dcterms:modified">2026-12-15T10:21:30Z</meta>');
    expect(second).toContain(`urn:uuid:${book.id}`);
  });

  it('глава без названия: в оглавлении и <title> есть подпись, в тексте нет пустого заголовка', async () => {
    const zip = buildEpubZip(book, [chapter('c1', '  ', '<p>Текст</p>', 0)], opts);
    const read = (name: string) => zip.file(`OEBPS/${name}`)!.async('string');
    expect(await read('nav.xhtml')).toContain('<a href="ch001.xhtml">Без названия</a>');
    expect(await read('toc.ncx')).toContain('<text>Без названия</text>');
    const ch = await read('ch001.xhtml');
    expect(ch).toContain('<title>Без названия</title>');
    expect(ch).not.toContain('<h2');
  });
});

it('подписывает главы без названия в HTML и PDF, когда заголовки включены', () => {
  const source = [chapter('c1', '', '<p>Начало</p>', 0), chapter('c2', '  ', '<p>Конец</p>', 1)];
  const headingsOpts = { ...opts, appendices: [], includeNotes: false };
  const printHtml = (includeChapterTitles: boolean) => {
    const write = vi.fn<(html: string) => void>();
    const popup = { document: { write, close: vi.fn() } } as unknown as Window;
    openPrintPdf(popup, book, source, {
      ...headingsOpts, pageSize: 'a5', authorName: '', includeChapterTitles,
    });
    return write.mock.calls[0][0];
  };
  for (const html of [buildHtmlDoc(book, source, headingsOpts), printHtml(true)]) {
    const { doc } = parseXml(html, 'text/html');
    expect([...doc.querySelectorAll('h2.chapter-title')].map((heading) => heading.textContent))
      .toEqual(['Без названия', 'Без названия']);
  }
  expect(buildHtmlDoc(book, source, { ...headingsOpts, includeChapterTitles: false })).not.toContain('Без названия');
  expect(printHtml(false)).not.toContain('Без названия');
});

describe('FB2: глава начинается с картинок', () => {
  // Схема: после заголовка одна картинка, затем обязательно не картинка. Иначе строгая читалка отклоняет книгу.
  const img = (n: number) => `<p><img src="https://x.test/${n}.png"></p>`;
  const image: ChapterImage = { data: new ArrayBuffer(1), mime: 'image/png', ext: 'png', width: 1, height: 1 };
  const chapterImages = new Map([1, 2].map((n) => [`https://x.test/${n}.png`, image]));
  const tags = (xml: string) => [...new DOMParser().parseFromString(xml, 'application/xml').querySelector('section')!.children].map((el) => el.tagName);
  const chapterTags = (content: string) => tags(buildFb2Doc(book, [{ id: 'c', title: 'Г', content }], { ...opts, includeNotes: false, chapterImages }));

  it.each([
    ['одна картинка', img(1), ['title', 'image', 'empty-line']],
    ['две подряд и текст', `${img(1)}${img(2)}<p>Текст</p>`, ['title', 'image', 'empty-line', 'image', 'p']],
    ['картинка и текст', `${img(1)}<p>Текст</p>`, ['title', 'image', 'p']],
  ])('%s', (_name, content, expected) => {
    expect(chapterTags(content)).toEqual(expected);
  });

  it('карта мира', () => {
    expect(tags(buildFb2Doc(book, [], { ...opts, includeNotes: false, mapImage: new ArrayBuffer(1) }))).toEqual(['title', 'image', 'empty-line']);
  });
});

describe('FB2', () => {
  const fb2 = buildFb2Doc(book, chapters, opts);

  it('well-formed XML', () => {
    expect(parseXml(fb2).error).toBeNull();
  });

  it('порядок title-info по XSD и полный document-info', () => {
    const { doc } = parseXml(fb2);
    const ti = doc.getElementsByTagName('title-info')[0];
    const order = Array.from(ti.children).map((c) => c.localName);
    const idx = (n: string) => order.indexOf(n);
    expect(order.slice(0, 2)).toEqual(['genre', 'genre']);
    expect(idx('author')).toBeGreaterThan(idx('genre'));
    expect(idx('book-title')).toBeGreaterThan(idx('author'));
    expect(idx('date')).toBeGreaterThan(idx('book-title'));
    expect(idx('lang')).toBeGreaterThan(idx('date'));
    expect(idx('sequence')).toBeGreaterThan(idx('lang'));
    const di = Array.from(doc.getElementsByTagName('document-info')[0].children).map((c) => c.localName);
    expect(di).toEqual(['author', 'program-used', 'date', 'id', 'version']);
  });

  it('жанры книги → коды fb2, неизвестный пропущен, fallback валиден', () => {
    expect(fb2Genres(book)).toEqual(['sf_fantasy', 'detective']);
    expect(fb2Genres({ genres: ['Своё'], genre: null })).toEqual(['russian_contemporary']);
  });

  // В перечне схемы FictionBook 2.0 нет `sf_epic` и `prose_contemporary`: строгая проверка отклоняла файл.
  it('жанры, которых нет в перечне FB2 2.0, заменены на коды из него', () => {
    expect(fb2Genres({ genres: ['Фэнтези (эпическое)'], genre: null })).toEqual(['sf_fantasy']);
    expect(fb2Genres({ genres: ['Лирическая проза'], genre: null })).toEqual(['russian_contemporary']);
  });

  it('pre/code, второй абзац в li, вложенный список, sup/sub и стихи не теряются', () => {
    expect(fb2).toContain('<code>письмо внутри кода</code>');
    expect(fb2).toContain('второй абзац пункта');
    expect(fb2).toContain('вложенный пункт');
    expect(fb2).toContain('<sub>2</sub>');
    expect(fb2).toContain('<sup>2</sup>');
    expect(fb2).toContain('<p>Строка стиха один</p>');
    expect(fb2).toContain('<p>Строка стиха два</p>');
    expect(fb2).toContain('<subtitle>* * *</subtitle>');
    expect(fb2).toContain('Действующие лица');
    expect(fb2).not.toContain('СПОЙЛЕР');
  });
});

describe('DOCX', () => {
  it('нет PageBreak-абзацев и пустых страниц; заголовки текста ниже заголовка главы', async () => {
    const docx = await buildDocxDocument(book, chapters, opts);
    const zip = await JSZip.loadAsync(await Packer.toBuffer(docx));
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).not.toContain('w:type="page"');
    // титул, оглавление, 2 главы, 2 приложения, общие заметки → 6 разрывов перед страницами
    expect(xml.match(/<w:pageBreakBefore\/>/g)?.length).toBe(6);
    expect(xml).toContain('письмо внутри кода');
    expect(xml).toContain('второй абзац пункта');
    expect(xml).toContain('вложенный пункт');
    // в тексте был <h1> — в DOCX он Heading2, глава — Heading1
    expect(xml).toMatch(/Heading2[\s\S]*Заголовок в тексте/);
    const core = await zip.file('docProps/core.xml')!.async('string');
    expect(core).toContain('Иван Петров');
  });
});

describe('DOCX: ссылки', () => {
  it('сохраняет адрес; соседние куски одной ссылки — одна ссылка', async () => {
    const text = '<p><a href="https://example.com/?a=1&amp;b=2">сайт <strong>автора</strong></a> и <a href="mailto:a@b.ru">почта</a></p>';
    const docx = await buildDocxDocument(book, [chapter('l1', 'Ссылки', text, 0)], opts);
    const zip = await JSZip.loadAsync(await Packer.toBuffer(docx));
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(rels).toContain('Target="https://example.com/?a=1&amp;b=2" TargetMode="External"');
    expect(rels).toContain('Target="mailto:a@b.ru" TargetMode="External"');
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml.match(/<w:hyperlink /g)).toHaveLength(2);
  });
});

describe('TXT / Markdown', () => {
  // Редактор хранит повторные пробелы неразрывными (B-59); в простом тексте они должны быть обычными.
  it('двойной пробел выгружается обычными пробелами, одиночный неразрывный остаётся', () => {
    const spaced = [chapter('c1', 'Глава', '<p>Раз.&nbsp; Два, ст.&nbsp;26</p>', 0)];
    for (const text of [buildTextDoc(book, spaced, opts), buildMarkdownDoc(book, spaced, opts)]) {
      expect(text).toContain('Раз.  Два, ст.\u00a026');
    }
  });

  it('код, списки и примечания попадают в текстовые форматы', () => {
    const txt = buildTextDoc(book, chapters, opts);
    expect(txt).toContain('письмо внутри кода');
    expect(txt).toContain('• пункт один');
    expect(txt).toContain('Примечание к главе');
    expect(txt).toContain('Действующие лица');
    const md = buildMarkdownDoc(book, chapters, opts);
    expect(md).toContain('```\nписьмо внутри кода\nвторая строка\n```');
    expect(md).toContain('  - вложенный пункт');
    expect(md).toContain('3. третий');
    expect(md).toContain('### Заголовок в тексте');
  });
});

describe('Служебные главы вне сквозной нумерации при экспорте', () => {
  const namedChapters = [
    chapter('c0', 'Пролог', '<p>Текст пролога</p>', 0),
    chapter('c1', 'Глава 1. Пробуждение', '<p>Текст первой главы</p>', 1),
    chapter('c2', 'Интерлюдия: Вражеский стан', '<p>Текст интерлюдии</p>', 2),
    chapter('c3', 'Глава 2. Наступление', '<p>Текст второй главы</p>', 3),
    chapter('c4', 'Эпилог', '<p>Текст эпилога</p>', 4),
  ];

  it('в FB2 служебные главы сохраняют статус без искажения названий', () => {
    const doc = buildFb2Doc(book, namedChapters, opts);
    expect(doc).toContain('<title><p>Пролог</p></title>');
    expect(doc).toContain('<title><p>Глава 1. Пробуждение</p></title>');
    expect(doc).toContain('<title><p>Интерлюдия: Вражеский стан</p></title>');
    expect(doc).toContain('<title><p>Глава 2. Наступление</p></title>');
    expect(doc).toContain('<title><p>Эпилог</p></title>');
  });

  it('в EPUB nav.xhtml и файлы глав содержат правильную структуру', async () => {
    const zip = buildEpubZip(book, namedChapters, opts);
    const nav = await zip.file('OEBPS/nav.xhtml')!.async('string');
    expect(nav).toContain('Пролог');
    expect(nav).toContain('Глава 1. Пробуждение');
    expect(nav).toContain('Интерлюдия: Вражеский стан');
    expect(nav).toContain('Глава 2. Наступление');
    expect(nav).toContain('Эпилог');
  });

  it('в Markdown и TXT заголовки глав и служебных частей форматируются без сбивки нумерации', () => {
    const md = buildMarkdownDoc(book, namedChapters, opts);
    expect(md).toContain('# Пролог');
    expect(md).toContain('# Глава 1. Пробуждение');
    expect(md).toContain('# Интерлюдия: Вражеский стан');
    expect(md).toContain('# Глава 2. Наступление');
    expect(md).toContain('# Эпилог');

    const txt = buildTextDoc(book, namedChapters, opts);
    expect(txt).toContain('Пролог');
    expect(txt).toContain('Глава 1. Пробуждение');
    expect(txt).toContain('Интерлюдия: Вражеский стан');
    expect(txt).toContain('Глава 2. Наступление');
    expect(txt).toContain('Эпилог');
  });
});

describe('sniffImageMime', () => {
  it('определяет тип по сигнатуре', () => {
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer)).toBe('image/jpeg');
    expect(sniffImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]).buffer)).toBe('image/webp');
    expect(sniffImageMime(new Uint8Array([1, 2, 3]).buffer)).toBeNull();
  });
});

describe('Приложение «Локации»: роль в сюжете (D-22)', () => {
  it('по умолчанию в книгу не попадает', () => {
    expect(buildLocationsAppendix(locations)!.entries[0].meta).toEqual(['Город']);
  });

  it('попадает, когда автор включил её', () => {
    expect(buildLocationsAppendix(locations, { includeRole: true })!.entries[0].meta).toEqual(['Город', 'столица']);
  });
});

describe('Markdown с картинками — архив (F-22)', () => {
  const src = (name: string) => `https://example.com/img/${name}`;
  const withImages = [
    chapter('c1', 'Один', `<p>До</p><img src="${src('a.png')}" alt="Карта [старая]"><blockquote><img src="${src('b.jpg')}"></blockquote>`, 0),
    chapter('c2', 'Два', `<ul><li><p>пункт</p><img src="${src('a.png')}"></li></ul><img src="${src('lost.png')}" alt="Пропавшая">`, 1),
  ];
  const image = (ext: string, byte: number) => ({ data: new Uint8Array([byte]).buffer, mime: `image/${ext}`, ext, width: 1, height: 1 });
  const opts: BuildOpts = {
    includeChapterTitles: true, includeTitlePage: true, language: 'ru-RU', includeNotes: false, notes: [], paragraphStyle: 'indent',
    chapterImages: new Map([[src('a.png'), image('png', 1)], [src('b.jpg'), image('jpg', 2)]]),
  };

  it('картинки лежат рядом, ссылки в .md относительные, повтор не дублирует файл', async () => {
    const { blob, missing } = await buildMarkdownZip(book, withImages, opts, 'книга.md');
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    expect(Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name).sort())
      .toEqual(['images/image-1.png', 'images/image-2.jpg', 'книга.md']);
    expect(await zip.file('images/image-2.jpg')!.async('uint8array')).toEqual(new Uint8Array([2]));
    const md = await zip.file('книга.md')!.async('string');
    expect(md).toContain('![Карта \\[старая\\]](images/image-1.png)');
    expect(md).toContain('> ![](images/image-2.jpg)');
    expect(md.match(/\(images\/image-1\.png\)/g)).toHaveLength(2);
    // Не скачалась — остаётся ссылка, по которой картинку ещё можно открыть.
    expect(md).toContain(`![Пропавшая](${src('lost.png')})`);
    expect(missing).toBe(1);
  });

  it('картинки есть только там, где они ведут по http(s)', () => {
    expect(hasChapterImages(withImages)).toBe(true);
    expect(hasChapterImages([chapter('c', 'Без', '<p>img src="https://x"</p><img src="data:image/png;base64,AA">', 0)])).toBe(false);
  });
});

// Один неотвечающий адрес не должен держать всю выгрузку на «Генерация…».
describe('fetchCoverData: картинка, которая не отвечает', () => {
  it('запрос идёт с ограничением по времени и по нему считается нескачанной', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'TimeoutError')));
    }));
    try {
      const result = fetchCoverData('https://example.test/slow.png');
      limit.abort();
      await expect(result).resolves.toBeUndefined();
      expect(timeout).toHaveBeenCalledWith(30_000);
    } finally {
      timeout.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
