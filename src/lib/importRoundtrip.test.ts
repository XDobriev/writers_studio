// @vitest-environment jsdom
// Экспорт из Студии и обратный импорт дают те же главы и то же выравнивание (B-34).
import { vi, describe, it, expect } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import { Packer } from 'docx';
import type { Book } from './supabase';
import type { Chapter } from './chapters';
import { type BuildOpts, buildMarkdownDoc, buildTextDoc } from './export';
import { buildDocxDocument } from './exportDocx';
import { buildEpubZip } from './exportEpub';
import { buildFb2Doc } from './exportFb2';
import { parseManuscript } from './importManuscript';
import { analyzeSplits, splitManuscript, type ImportedChapter } from './importSplit';

const book = {
  id: '3f1d2c4b-1111-4222-8333-444455556666', user_id: 'u1', title: 'Река & «берега»', author: 'Иван Петров',
  genre: 'Фэнтези', genres: ['Фэнтези'], cover: null, series_id: null, series_order: null,
} as unknown as Book;

const chapter = (id: string, title: string, content: string, position: number) =>
  ({ id, title, content, position, book_id: book.id, words: 3 }) as unknown as Chapter;

const chapters = [
  chapter('c1', 'Встреча у реки', '<p style="text-align: center">Эпиграф по центру</p><p>Обычный абзац.</p><p style="text-align: right">Подпись справа</p>', 0),
  chapter('c2', 'Пролог', '<h2 style="text-align: center">Подзаголовок</h2><p style="text-align: justify">Абзац по ширине, довольно длинный.</p><hr><p>После разрыва.</p>', 1),
  chapter('c3', 'Задуманная глава', '', 2),
  chapter('c4', 'Дорога домой', '<p>Первый абзац.</p><p>Строка стиха<br>Вторая строка</p>', 3),
];

const opts: BuildOpts = {
  includeChapterTitles: true, includeTitlePage: true, language: 'ru-RU',
  includeNotes: false, notes: [], paragraphStyle: 'indent',
};

// Обложка попадает в экспорт по умолчанию, когда у книги есть картинка (1×1 PNG).
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const cover = { data: PNG.buffer as ArrayBuffer, mime: 'image/png', ext: 'png' };

const utf8 = (s: string) => new TextEncoder().encode(s).slice().buffer as ArrayBuffer;
/** Имя, под которым браузер сохраняет файл: из названия и даты. */
const fileName = (ext: string) => `река-берега-2026-12-08.${ext}`;

const files: Record<string, (o: BuildOpts, b: Book, c: Chapter[]) => Promise<ArrayBuffer>> = {
  docx: async (o, b, c) => new Uint8Array(await Packer.toBuffer(await buildDocxDocument(b, c, o))).buffer as ArrayBuffer,
  epub: async (o, b, c) => buildEpubZip(b, c, o).generateAsync({ type: 'arraybuffer' }),
  fb2: async (o, b, c) => utf8(buildFb2Doc(b, c, o)),
  txt: async (o, b, c) => utf8(buildTextDoc(b, c, o)),
  md: async (o, b, c) => utf8(buildMarkdownDoc(b, c, o)),
};

async function roundtrip(ext: string, o: Partial<BuildOpts> = {}, b: Book = book, source: Chapter[] = chapters) {
  const parsed = await parseManuscript(await files[ext]({ ...opts, ...o }, b, source), fileName(ext));
  const { defaultMode } = analyzeSplits(parsed.units, parsed.title);
  return { parsed, chapters: splitManuscript(parsed.units, defaultMode, parsed.title) };
}

describe('Markdown: индексы переживают повторный перенос', () => {
  it('sup и sub остаются разметкой, а набранные автором теги — текстом', async () => {
    const content = '<p>H<sub>2</sub>O, 24 м<sup>2</sup>, сноска<sup>[1]</sup>.</p>'
      + '<p>Тег &lt;sup&gt;2&lt;/sup&gt; и <code>&lt;sub&gt;x&lt;/sub&gt;</code></p>';
    const first = await roundtrip('md', {}, book, [chapter('s1', 'Индексы', content, 0)]);
    const second = await roundtrip('md', {}, book, [chapter('s1', 'Индексы', first.chapters[0].html, 0)]);
    for (const { chapters: [got] } of [first, second]) {
      expect(got.html).toContain('H<sub>2</sub>O, 24 м<sup>2</sup>, сноска<sup>[1]</sup>.');
      expect(got.html).toContain('Тег &lt;sup&gt;2&lt;/sup&gt; и &lt;sub&gt;x&lt;/sub&gt;');
    }
  });
});

/** [тег, выравнивание, текст] всех выровненных блоков. */
function aligned(list: { content?: string | null; html?: string }[]) {
  return list.flatMap((c) => {
    const doc = new DOMParser().parseFromString(c.html ?? c.content ?? '', 'text/html');
    return Array.from(doc.body.querySelectorAll<HTMLElement>('p, h1, h2, h3'))
      .filter((el) => el.style.textAlign)
      .map((el) => `${el.style.textAlign}: ${el.textContent}`);
  });
}

const titles = (list: ImportedChapter[] | Chapter[]) => list.map((c) => c.title);

describe.each(['docx', 'epub', 'txt', 'md'])('%s: экспорт и обратный импорт', (ext) => {
  it('даёт те же главы, включая пустую', async () => {
    const result = await roundtrip(ext);
    expect(titles(result.chapters)).toEqual(titles(chapters));
    expect(result.chapters[0].html).not.toContain(book.title);
    expect(result.chapters[0].html).not.toContain('Иван Петров');
    expect(result.parsed.title).toBe(book.title);
    expect(result.parsed.author).toBe(book.author);
  });

  it('без автора и жанра не добавляет главу из названия', async () => {
    const bare = { ...book, author: null, genre: null } as Book;
    const result = await roundtrip(ext, {}, bare);
    expect(titles(result.chapters)).toEqual(titles(chapters));
    expect(result.chapters[0].html).not.toContain('берега');
    expect(result.parsed.author).toBeNull();
  });

  it('книга из одной главы сохраняет её название', async () => {
    const result = await roundtrip(ext, {}, book, chapters.slice(0, 1));
    expect(titles(result.chapters)).toEqual(['Встреча у реки']);
  });
});

it.each(['h1', 'h2'])('docx: подзаголовки %s остаются внутри единственной главы', async (heading) => {
  const source = [chapter('c1', 'Одна',
    '<' + heading + '>Первый подзаголовок</' + heading + '><p>Первый абзац.</p>'
    + '<' + heading + '>Второй подзаголовок</' + heading + '><p>Второй абзац.</p>', 0)];
  const result = await roundtrip('docx', { includeTitlePage: false }, book, source);

  expect(titles(result.chapters)).toEqual(['Одна']);
  expect(analyzeSplits(result.parsed.units, result.parsed.title).options)
    .toContainEqual({ mode: 'headings', count: 1, available: true });
  const doc = new DOMParser().parseFromString(result.chapters[0].html, 'text/html');
  expect(Array.from(doc.body.querySelectorAll('h2, h3'), (el) => el.textContent))
    .toEqual(['Первый подзаголовок', 'Второй подзаголовок']);
  expect(Array.from(doc.body.querySelectorAll('p'), (el) => el.textContent))
    .toEqual(['Первый абзац.', 'Второй абзац.']);
});

it('docx: титульный лист не превращает внутренние «Пролог» и «Эпилог» в главы', async () => {
  const source = [chapter('c1', 'Одна', '<h1>Пролог</h1><p>Первый абзац.</p><h1>Эпилог</h1><p>Второй абзац.</p>', 0)];
  const result = await roundtrip('docx', { includeTitlePage: true }, book, source);

  expect(titles(result.chapters)).toEqual(['Одна']);
  const doc = new DOMParser().parseFromString(result.chapters[0].html, 'text/html');
  expect(Array.from(doc.body.children, (el) => el.textContent))
    .toEqual(['Пролог', 'Первый абзац.', 'Эпилог', 'Второй абзац.']);
});

it.each(['docx', 'epub', 'fb2', 'txt', 'md'])('%s: сохраняет границы глав без названия', async (ext) => {
  const source = [
    chapter('c1', 'Первая', '<p>Только первая.</p>', 0),
    chapter('c2', '', '<p>Chapter 2 tells a short story.</p>', 1),
    chapter('c3', '  ', '<p>Только третья.</p>', 2),
    chapter('c4', '', '<p></p>', 3),
    chapter('c5', 'Последняя', '<p>Только последняя.</p>', 4),
  ];
  const result = await roundtrip(ext, {}, book, source);

  expect(titles(result.chapters)).toEqual(['Первая', 'Без названия', 'Без названия', 'Без названия', 'Последняя']);
  expect(result.chapters.map(({ html }) => new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim()))
    .toEqual(['Только первая.', 'Chapter 2 tells a short story.', 'Только третья.', '', 'Только последняя.']);
});

it('epub: подзаголовки внутри безымянных глав остаются в тексте', async () => {
  const source = [
    chapter('c1', '', `<h2>Первый подзаголовок</h2><p>На вывеске было написано «${book.title}».</p>`, 0),
    chapter('c2', '', '<h2>Второй подзаголовок</h2><p>Второй абзац.</p>', 1),
  ];
  const result = await roundtrip('epub', {}, book, source);

  expect(titles(result.chapters)).toEqual(['Без названия', 'Без названия']);
  expect(result.chapters[0].html).toContain('<h3>Первый подзаголовок</h3>');
  const firstChapter = new DOMParser().parseFromString(result.chapters[0].html, 'text/html');
  expect(firstChapter.body.textContent).toContain(`На вывеске было написано «${book.title}».`);
  expect(result.chapters[1].html).toContain('<h3>Второй подзаголовок</h3>');
});

it('fb2: без заголовков сохраняет первый абзац единственной главы', async () => {
  const text = 'Chapter 2 tells a short story.';
  const source = [chapter('c1', 'Без названия', `<p>${text}</p><p>Продолжение главы.</p>`, 0)];
  const result = await roundtrip('fb2', { includeChapterTitles: false }, book, source);

  expect(result.chapters).toHaveLength(1);
  expect(result.chapters[0].html).toContain(text);
});

/** Текст всех абзацев всех глав по порядку. */
const paragraphs = (list: ImportedChapter[]) => list.flatMap((c) =>
  Array.from(new DOMParser().parseFromString(c.html, 'text/html').body.querySelectorAll('p'), (el) => el.textContent ?? ''));

// B-40: бесплатные форматы резервной копии возвращают текст как был.
describe('md: служебные символы в начале и конце строки (B-40)', () => {
  const tricky = ['1. Введение', '2019. Год.', '3) Третий пункт', '- Привет', '+ плюс', '> не цитата', '# не заголовок', '#хэштег'];

  it('название книги и главы с «#» на конце не теряют его', async () => {
    const source = [chapter('c1', 'Язык C#', '<p>Текст.</p>', 0), chapter('c2', 'Нота F##', '<p>Ещё.</p>', 1)];
    const result = await roundtrip('md', {}, { ...book, title: 'Язык C#' } as Book, source);

    expect(result.parsed.title).toBe('Язык C#');
    expect(titles(result.chapters)).toEqual(['Язык C#', 'Нота F##']);
  });

  it('абзацы, похожие на список, цитату или заголовок, остаются абзацами', async () => {
    const source = [chapter('c1', 'Глава', tricky.map((t) => `<p>${t.replace('>', '&gt;')}</p>`).join(''), 0)];
    const result = await roundtrip('md', {}, book, source);

    expect(paragraphs(result.chapters)).toEqual(tricky);
    expect(result.chapters[0].html).not.toMatch(/<(ol|ul|blockquote|h\d)/);
  });

  it('строка после переноса внутри абзаца тоже не становится списком', async () => {
    const source = [chapter('c1', 'Глава', '<p>Начало<br>1. Не пункт<br>- Не пункт</p>', 0)];
    const result = await roundtrip('md', {}, book, source);

    expect(result.chapters[0].html).not.toMatch(/<(ol|ul)/);
    expect(result.chapters[0].html).toContain('1. Не пункт');
    expect(result.chapters[0].html).toContain('- Не пункт');
  });
});

describe('txt: стихи собственного экспорта не склеиваются (B-40)', () => {
  it('строки каждой строфы остаются раздельными, хотя блоков с переносами больше половины', async () => {
    const source = [chapter('c1', 'Стихи',
      '<p>Первая строка<br>Вторая строка</p><p>Третья строка<br>Четвёртая строка</p><p>Пятая строка<br>Шестая строка</p>', 0)];
    const result = await roundtrip('txt', {}, book, source);

    expect(paragraphs(result.chapters)).toEqual([
      'Первая строка', 'Вторая строка', 'Третья строка', 'Четвёртая строка', 'Пятая строка', 'Шестая строка',
    ]);
  });
});

describe.each(['docx', 'epub'])('%s: оформление', (ext) => {
  it('сохраняет выравнивание абзацев и заголовков', async () => {
    const result = await roundtrip(ext);
    expect(aligned(result.chapters)).toEqual(aligned(chapters));
  });

  it.each([true, false])('обложка не становится главой (титульный лист: %s)', async (includeTitlePage) => {
    const result = await roundtrip(ext, { cover, includeTitlePage });
    expect(titles(result.chapters)).toEqual(titles(chapters));
  });
});
