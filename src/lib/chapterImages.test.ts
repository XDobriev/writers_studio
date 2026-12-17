// @vitest-environment jsdom
import { vi, describe, it, expect } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));

import JSZip from 'jszip';
import { Document, Packer, Paragraph, ImageRun } from 'docx';
import { normalizeImportHtml } from './importSanitize';
import { cleanImportAlt, referencedImageIds, rewriteImportImages } from './importImages';
import { parseManuscript } from './importManuscript';
import { splitManuscript } from './importSplit';
import type { Book } from './supabase';
import type { Chapter } from './chapters';
import { buildHtmlDoc, buildMarkdownDoc, type BuildOpts, type ChapterImage } from './export';
import { buildFb2Doc } from './exportFb2';
import { buildEpubZip } from './exportEpub';
import { buildDocxDocument } from './exportDocx';

// PNG 1×1
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const URL_1 = 'https://x.supabase.co/storage/v1/object/public/chapter-images/u/b/1.webp';

describe('метки картинок импорта', () => {
  it('img с меткой — отдельный блок, текст абзаца сохраняется, чужие img выбрасываются', () => {
    const html = normalizeImportHtml(
      '<p>До <img data-import-id="img1"> после</p><p><img data-import-id="img2"></p><p><img src="https://evil/x.png">Текст</p>',
    );
    expect(html).toBe('<p>До  после</p><img data-import-id="img1"><img data-import-id="img2"><p>Текст</p>');
    expect(referencedImageIds(html)).toEqual(['img1', 'img2']);
  });

  it('rewriteImportImages: URL подставляется, не загрузившаяся картинка убирается', () => {
    const html = '<p>a</p><img data-import-id="img1"><img data-import-id="img2">';
    expect(rewriteImportImages(html, new Map([['img1', URL_1]]))).toBe(`<p>a</p><img src="${URL_1}">`);
  });
});

describe('импорт: файлы с картинками', () => {
  it('DOCX: картинка уходит в images, в тексте — метка', async () => {
    const doc = new Document({ sections: [{ children: [
      new Paragraph('Перед'),
      new Paragraph({ children: [new ImageRun({ data: PNG, transformation: { width: 10, height: 10 }, type: 'png' })] }),
      new Paragraph('После'),
    ] }] });
    const buf = await Packer.toBuffer(doc);
    const r = await parseManuscript(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, 'a.docx');
    const ids = r.units.flatMap((u) => referencedImageIds(u.html));
    expect(ids).toHaveLength(1);
    expect(r.images.get(ids[0])?.mime).toBe('image/png');
    expect(r.images.get(ids[0])?.bytes.length).toBeGreaterThan(10);
  });

  it('FB2: <image> + <binary> → метка и байты', async () => {
    const b64 = btoa(String.fromCharCode(...PNG));
    const fb2 = `<?xml version="1.0" encoding="UTF-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>Т</book-title></title-info></description><body><section><title><p>Глава</p></title><p>Текст</p><image l:href="#pic"/><p>Ещё</p></section></body><binary id="pic" content-type="image/png">${b64}</binary></FictionBook>`;
    const r = await parseManuscript(new TextEncoder().encode(fb2).buffer as ArrayBuffer, 'a.fb2');
    expect(r.units[0].html).toContain('data-import-id="pic"');
    expect(r.images.get('pic')?.mime).toBe('image/png');
  });

  it('FB2: картинка внутри абзаца сохраняется между соседними абзацами', async () => {
    const b64 = btoa(String.fromCharCode(...PNG));
    const fb2 = `<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:x="http://www.w3.org/1999/xlink">
      <body><section><p>До</p><p><image x:href="#figure"/></p><p>После</p></section></body>
      <binary id="figure" content-type="image/png">${b64}</binary>
    </FictionBook>`;
    const result = await parseManuscript(new TextEncoder().encode(fb2).buffer as ArrayBuffer, 'figures.fb2');
    expect(result.units[0].html).toBe('<p>До</p><img data-import-id="figure"><p>После</p>');
    expect(result.images.get('figure')?.bytes).toEqual(PNG);
  });

  it('EPUB: <img src> относительно файла → метка и байты из архива', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Книга</dc:title></metadata><manifest><item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/><item id="i1" href="img/a.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/></spine></package>');
    zip.file('OEBPS/text/c1.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Глава</h1><p>Текст главы</p><div><img src="../img/a.png" alt=""/></div></body></html>');
    zip.file('OEBPS/img/a.png', PNG);
    const r = await parseManuscript(await zip.generateAsync({ type: 'arraybuffer' }), 'a.epub');
    const ids = r.units.flatMap((u) => referencedImageIds(u.html));
    expect(ids).toHaveLength(1);
    expect(r.images.get(ids[0])?.bytes.length).toBe(PNG.length);
  });

  it.each(['guide', 'cover-image'])(
    'EPUB: страницы с иллюстрациями сохраняются после разбивки, отдельно от обложки (%s)',
    async (coverMarker) => {
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
    zip.file('book.opf', `<package version="2.0"><metadata><title>Книга</title></metadata>
      <manifest><item id="cover" href="front.xhtml" media-type="application/xhtml+xml"/>
        ${coverMarker === 'cover-image' ? '<item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>' : ''}
        <item id="plate" href="plate.xhtml" media-type="application/xhtml+xml"/>
        <item id="part" href="part.xhtml" media-type="application/xhtml+xml"/>
        <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>
      <spine><itemref idref="cover"/><itemref idref="plate"/><itemref idref="part"/><itemref idref="chapter"/></spine>
      ${coverMarker === 'guide' ? '<guide><reference type="cover" href="front.xhtml"/></guide>' : ''}
      </package>`);
    const addPage = (name: string, html: string) => zip.file(`${name}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`);
    addPage('front', '<div><img src="cover.png"/></div>');
    addPage('plate', '<div><img src="plate.png"/></div>');
    addPage('part', '<h1>Часть I</h1><p><img src="part.png"/></p>');
    addPage('chapter', '<h1>Глава 1</h1><p>Текст главы.</p>');
    for (const name of ['cover.png', 'plate.png', 'part.png']) zip.file(name, PNG);

    const parsed = await parseManuscript(await zip.generateAsync({ type: 'arraybuffer' }), 'book.epub');
    const chapters = splitManuscript(parsed.units, 'headings', parsed.title);
    expect(chapters.map((chapter) => referencedImageIds(chapter.html).length)).toEqual([1, 1, 0]);
    expect(chapters[1].title).toBe('Часть I');
    expect(parsed.images.size).toBe(2);
  });

  it.each(['chapter.xhtml#%D0%BE%D0%B1%D0%BB%D0%BE%D0%B6%D0%BA%D0%B0', 'chapter.xhtml'])(
    'EPUB: ссылка на обложку сохраняет текст и иллюстрации из того же файла (%s)',
    async (coverHref) => {
      const zip = new JSZip();
      zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
      zip.file('book.opf', `<package><metadata><title>Книга</title></metadata>
        <manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="chapter"/></spine>
        <guide><reference type="cover" href="${coverHref}"/></guide></package>`);
      zip.file('chapter.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml"><body>
        <div id="обложка" ${coverHref.includes('#') ? '' : 'epub:type="cover" xmlns:epub="http://www.idpf.org/2007/ops"'}><img src="cover.png"/></div>
        <h1>Глава</h1><p>Текст главы.</p><p><img src="figure.png"/></p>
        </body></html>`);
      zip.file('cover.png', Uint8Array.of(...PNG, 0));
      zip.file('figure.png', PNG);

      const parsed = await parseManuscript(await zip.generateAsync({ type: 'arraybuffer' }), 'book.epub');
      expect(parsed.units).toHaveLength(1);
      expect(parsed.units[0].html).toContain('Текст главы.');
      expect(referencedImageIds(parsed.units[0].html)).toHaveLength(1);
      expect(parsed.images.size).toBe(1);
      expect([...parsed.images.values()][0].bytes).toEqual(PNG);
    },
  );
});

// B-57: описание картинки (`alt`) из исходного файла доходит до поля «Описание картинки» и в экспорт.
describe('импорт: описания картинок', () => {
  const urls = new Map([['img1', URL_1]]);
  const finalHtml = (html: string) => rewriteImportImages(normalizeImportHtml(html), urls);

  it('очистка и подстановка URL сохраняют описание, в том числе с кавычками', () => {
    expect(finalHtml('<p>Текст</p><img data-import-id="img1" alt="Карта &quot;Севера&quot; &amp; порта">'))
      .toBe(`<p>Текст</p><img src="${URL_1}" alt="Карта &quot;Севера&quot; &amp; порта">`);
  });

  it('описание рядом с меткой внутри абзаца тоже переживает очистку', () => {
    expect(finalHtml('<p>До <img data-import-id="img1" alt="Герб"> после</p>')).toContain(`<img src="${URL_1}" alt="Герб">`);
  });

  it('без описания картинка остаётся без alt', () => {
    expect(finalHtml('<img data-import-id="img1">')).toBe(`<img src="${URL_1}">`);
  });

  it.each([
    ['IMG_0042.JPG'], ['image1.png'], ['фото.jpeg'], ['C:\\Users\\a\\Pictures\\cover.png'], ['/tmp/x/cover.webp'],
    ['Picture 1'], ['image'], ['Рисунок 3'], ['   '],
  ])('имя файла и служебная подпись «%s» описанием не считаются', (alt) => {
    expect(cleanImportAlt(alt)).toBe('');
  });

  it('cleanImportAlt: пробелы схлопываются, угловые скобки убираются, длина — как в поле описания', () => {
    expect(cleanImportAlt('  Карта \n  <порта>  ')).toBe('Карта порта');
    expect(cleanImportAlt('а'.repeat(400))).toHaveLength(300);
  });

  it('DOCX: описание из «Альтернативного текста» Word', async () => {
    const doc = new Document({ sections: [{ children: [
      new Paragraph({ children: [new ImageRun({ data: PNG, transformation: { width: 10, height: 10 }, type: 'png', altText: { name: 'Рисунок 1', description: 'Корабль у причала', title: '' } })] }),
    ] }] });
    const buf = await Packer.toBuffer(doc);
    const r = await parseManuscript(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, 'a.docx');
    const [id] = r.units.flatMap((u) => referencedImageIds(u.html));
    expect(rewriteImportImages(r.units[0].html, new Map([[id, URL_1]]))).toContain(`<img src="${URL_1}" alt="Корабль у причала">`);
  });

  const epub = async (img: string) => {
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
    zip.file('book.opf', '<package><metadata><title>Книга</title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>');
    zip.file('c.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Глава</h1><p>Текст</p>${img}</body></html>`);
    zip.file('a.png', PNG);
    const r = await parseManuscript(await zip.generateAsync({ type: 'arraybuffer' }), 'a.epub');
    const [id] = r.units.flatMap((u) => referencedImageIds(u.html));
    return rewriteImportImages(r.units[0].html, new Map([[id, URL_1]]));
  };

  it('EPUB: alt переносится', async () => {
    expect(await epub('<p><img src="a.png" alt="Вид на порт"/></p>')).toContain(`<img src="${URL_1}" alt="Вид на порт">`);
  });

  it('EPUB: пустой alt и имя файла вместо описания не переносятся', async () => {
    expect(await epub('<p><img src="a.png" alt=""/></p>')).toContain(`<img src="${URL_1}">`);
    expect(await epub('<p><img src="a.png" alt="a.png"/></p>')).toContain(`<img src="${URL_1}">`);
  });

  it('FB2: атрибут alt у <image> переносится', async () => {
    const b64 = btoa(String.fromCharCode(...PNG));
    const fb2 = `<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:x="http://www.w3.org/1999/xlink">
      <body><section><p>До</p><image x:href="#figure" alt="Схема &quot;замка&quot;"/><p>После</p></section></body>
      <binary id="figure" content-type="image/png">${b64}</binary></FictionBook>`;
    const r = await parseManuscript(new TextEncoder().encode(fb2).buffer as ArrayBuffer, 'figures.fb2');
    expect(rewriteImportImages(r.units[0].html, new Map([['figure', URL_1]]))).toContain(`<img src="${URL_1}" alt="Схема &quot;замка&quot;">`);
  });
});

describe('экспорт глав с картинками', () => {
  const book = { id: 'b1', title: 'Книга', author: 'А', genre: null, genres: [] } as unknown as Book;
  const chapters = [{
    id: 'c1', title: 'Глава', position: 0, words: 1,
    content: `<p>Текст</p><img src="${URL_1}"><p>Дальше</p><img src="https://x/missing.png">`,
  } as unknown as Chapter];
  const img: ChapterImage = { data: PNG.buffer.slice(0) as ArrayBuffer, mime: 'image/png', ext: 'png', width: 1, height: 1 };
  const opts: BuildOpts = {
    includeChapterTitles: true, includeTitlePage: false, language: 'ru-RU', includeNotes: false, notes: [],
    paragraphStyle: 'indent', chapterImages: new Map([[URL_1, img]]),
  };

  it('EPUB: файл в OEBPS/images, item в манифесте, src относительный; неизвестная картинка убрана', async () => {
    const zip = buildEpubZip(book, chapters, opts);
    expect(zip.file('OEBPS/images/ch-1.png')).toBeTruthy();
    expect(await zip.file('OEBPS/content.opf')!.async('string')).toContain('href="images/ch-1.png" media-type="image/png"');
    const xhtml = await zip.file('OEBPS/ch001.xhtml')!.async('string');
    expect(xhtml).toContain('<img src="images/ch-1.png" alt="" width="1" height="1"/>'); // без описания alt пустой
    expect(xhtml).not.toContain('missing.png');
  });

  it('EPUB: ограничивает размер высокой иллюстрации, сохраняя пропорции', async () => {
    const zip = buildEpubZip(book, chapters, {
      ...opts,
      chapterImages: new Map([[URL_1, { ...img, width: 800, height: 1600 }]]),
    });
    const xhtml = await zip.file('OEBPS/ch001.xhtml')!.async('string');
    expect(xhtml).toContain('<img src="images/ch-1.png" alt="" width="150" height="300"/>');
  });

  it('FB2: <image> и <binary> на месте, без дублей', () => {
    const fb2 = buildFb2Doc(book, chapters, opts);
    expect(fb2).toContain('<image l:href="#chimg-1"/>');
    expect(fb2).toContain('<binary id="chimg-1" content-type="image/png">');
    expect(fb2.match(/<binary id="chimg-/g)).toHaveLength(1);
  });

  it('DOCX: картинка попадает в документ', async () => {
    const buf = await Packer.toBuffer(await buildDocxDocument(book, chapters, opts));
    const zip = await JSZip.loadAsync(buf);
    expect(Object.keys(zip.files).some((f) => f.startsWith('word/media/'))).toBe(true);
  });

  it('HTML: картинка встроена как data: URI; Markdown: ссылка', () => {
    const html = buildHtmlDoc(book, chapters, opts);
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain(URL_1);
    expect(buildMarkdownDoc(book, chapters, opts)).toContain(`![](${URL_1})`);
  });
});

describe('описание картинки доходит до файла (B-55)', () => {
  const book = { id: 'b1', title: 'Книга', author: 'Автор', cover: null } as unknown as Book;
  const chapters = [{
    id: 'c1', title: 'Глава', position: 0, words: 1,
    content: `<p>Текст</p><img src="${URL_1}" alt="Маяк &amp; шторм &quot;ночью&quot;">`,
  } as unknown as Chapter];
  const img: ChapterImage = { data: PNG.buffer.slice(0) as ArrayBuffer, mime: 'image/png', ext: 'png', width: 1, height: 1 };
  const opts: BuildOpts = {
    includeChapterTitles: true, includeTitlePage: false, language: 'ru-RU', includeNotes: false, notes: [],
    paragraphStyle: 'indent', chapterImages: new Map([[URL_1, img]]),
  };
  const escaped = 'alt="Маяк &amp; шторм &quot;ночью&quot;"';

  it('EPUB, FB2 и HTML', async () => {
    expect(await buildEpubZip(book, chapters, opts).file('OEBPS/ch001.xhtml')!.async('string')).toContain(escaped);
    expect(buildFb2Doc(book, chapters, opts)).toContain(`<image l:href="#chimg-1" ${escaped}/>`);
    expect(buildHtmlDoc(book, chapters, opts)).toContain('Маяк &amp; шторм');
  });

  it('DOCX', async () => {
    const zip = await JSZip.loadAsync(await Packer.toBuffer(await buildDocxDocument(book, chapters, opts)));
    expect(await zip.file('word/document.xml')!.async('string')).toContain('descr="Маяк &amp; шторм &quot;ночью&quot;"');
  });
});
