// Конвертер Word → FB2 и EPUB на публичной странице `/docx-v-fb2`. Описание: docs/features/docx-converter.md.
// Рукопись читают и собирают те же модули, что импорт и экспорт студии, прямо в браузере. Грузить лениво.
import { slugify, sniffImageMime, toChapterImage, toEbookCover, type BuildOpts, type ChapterImage, type CoverData } from './export';
import { buildEpubBlob } from './exportEpub';
import { buildFb2Doc } from './exportFb2';
import { imageExtension, referencedImageIds, rewriteImportImages } from './importImages';
import { detectImportFormat, isLegacyWordFileName, readManuscript } from './importManuscript';
import { analyzeSplits, splitManuscript, type SplitMode } from './importSplit';
import { sanitizeChapterHtml } from './sanitizeChapter';
import { countChars } from './textCount';
import { newClientUuid } from './uuid';

export type EbookFormat = 'fb2' | 'epub';

export interface DocxChapter {
  title: string;
  /** Для сборки: картинки адресами `https://file.local/<id>`. */
  html: string;
  /** Для показа: очищено, картинки адресами `blob:`. */
  preview: string;
  chars: number;
}

interface BookFile {
  blob: Blob;
  name: string;
  /** Сколько картинок не удалось прочитать: в файл они не попали. */
  lostImages: number;
}

export interface DocxBook {
  title: string;
  author: string;
  /** Что в книге будет не так, как в Word. */
  notices: string[];
  /** Доступные способы деления на главы; `mode` — выбранный сразу. */
  modes: SplitMode[];
  mode: SplitMode;
  chapters: DocxChapter[];
  split: (mode: SplitMode) => DocxChapter[];
  build: (format: EbookFormat, data: { title: string; author: string; chapters: DocxChapter[]; cover?: CoverData }) => Promise<BookFile>;
  /** Отпустить картинки предпросмотра, когда рукопись закрыта. */
  release: () => void;
}

/** Сборщики и очистка понимают только http-адреса; в сеть по этому никто не ходит. */
const LOCAL = 'https://file.local/';
const NEED_DOCX = 'Здесь нужен файл Word с расширением .docx. Откройте рукопись в Word или Google Документах и сохраните как .docx.';

const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));

export async function readDocxBook(file: File): Promise<DocxBook> {
  // Старый .doc объясняет сам разборщик.
  if (!isLegacyWordFileName(file.name) && detectImportFormat(file.name) !== 'docx') throw new Error(NEED_DOCX);
  const parsed = await readManuscript(file);
  await yieldToMain();
  const { options, defaultMode } = analyzeSplits(parsed.units, parsed.title);
  await yieldToMain();

  // Метка есть и у картинки без байтов (внешняя ссылка в Word): такие тоже считаем потерянными.
  const localUrls = new Map(parsed.units.flatMap((u) => referencedImageIds(u.html)).map((id) => [id, LOCAL + encodeURIComponent(id)]));
  const sources = new Map([...localUrls].flatMap(([id, url]) => {
    const bytes = parsed.images.get(id)?.bytes;
    const source = bytes && toCoverData(bytes.slice().buffer as ArrayBuffer);
    return source ? [[url, source] as const] : [];
  }));
  const blobUrls = new Map([...sources].map(([url, { data, mime }]) => [url, URL.createObjectURL(new Blob([data], { type: mime }))]));

  const split = (mode: SplitMode) => splitManuscript(parsed.units, mode, parsed.title).map((c): DocxChapter => {
    const html = rewriteImportImages(c.html, localUrls);
    return {
      title: c.title,
      html,
      preview: sanitizeChapterHtml(html).replace(/(<img\b[^>]*?\ssrc=")([^"]+)(")/g, (tag, before: string, src: string, after: string) => {
        if (!src.startsWith(LOCAL)) return tag;
        const url = blobUrls.get(src);
        return url ? before + url + after : '<img alt="Картинка не прочитана"';
      }),
      chars: countChars(c.html),
    };
  });
  const release = () => { for (const url of blobUrls.values()) URL.revokeObjectURL(url); };
  const chapters = split(defaultMode);
  if (!chapters.length) {
    release();
    throw new Error('В файле не найден текст.');
  }

  // Один id на рукопись: повторно скачанный файл обновит книгу в читалке, а не добавит вторую.
  const id = newClientUuid();
  // Оба формата берут одни и те же картинки: перекодируем их один раз.
  let prepared: Promise<Map<string, ChapterImage>> | undefined;
  const prepareImages = async () => {
    const out = new Map<string, ChapterImage>();
    for (const [url, source] of sources) {
      const image = await toChapterImage(source, true);
      if (image) out.set(url, image);
    }
    return out;
  };

  return {
    title: parsed.title,
    author: parsed.author ?? '',
    notices: parsed.notices,
    modes: options.filter((o) => o.available).map((o) => o.mode),
    mode: defaultMode,
    chapters,
    split,
    async build(format, data) {
      const chapterImages = await (prepared ??= prepareImages());
      const title = data.title.trim() || 'Без названия';
      const book = { id, title, author: data.author.trim(), genres: [], genre: null };
      const content = data.chapters.map((c, i) => ({ id: String(i), title: c.title, content: c.html }));
      const opts: BuildOpts = {
        includeChapterTitles: true, includeTitlePage: true, language: 'ru-RU',
        includeNotes: false, notes: [], paragraphStyle: 'indent', chapterImages, cover: data.cover,
      };
      const blob = format === 'fb2'
        ? new Blob([buildFb2Doc(book, content, opts)], { type: 'application/xml;charset=utf-8' })
        : await buildEpubBlob(book, content, opts);
      const used = new Set(content.flatMap((c) => [...c.content.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/g)].map((m) => m[1])));
      return {
        blob,
        name: `${slugify(title)}.${format}`,
        lostImages: [...used].filter((src) => !chapterImages.has(src)).length,
      };
    },
    release,
  };
}

function toCoverData(data: ArrayBuffer): CoverData | undefined {
  const mime = sniffImageMime(data);
  return mime ? { data, mime, ext: imageExtension(mime) ?? 'jpg' } : undefined;
}

export async function readCover(file: File): Promise<CoverData> {
  const cover = await toEbookCover(toCoverData(await file.arrayBuffer()));
  if (!cover) throw new Error('Не удалось прочитать картинку. Подойдёт обложка в JPEG, PNG или WebP.');
  return cover;
}
