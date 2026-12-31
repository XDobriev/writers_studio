import JSZip from 'jszip';
import { IMPORT_IMAGE_ATTR, type ImportImages } from './importImages';
import { OWN_EXPORT_MARK } from './exportModel';
import { FOOTNOTE_MARK } from './importSanitize';

// DOCX → HTML через mammoth (грузится динамически — отдельный чанк, как docx в экспорте).
// Стили Word «Заголовок 1/2/3» → h1–h3 (по ним режем на главы), «Название» → h1
// (титульная строка потом отбрасывается, если совпала с названием книги).

export interface DocxResult {
  title: string | null;
  author: string | null;
  html: string;
  images: ImportImages;
  /** Файл выгружен самой Студией. */
  ownExport: boolean;
  hasTitlePage: boolean;
  /** Что перенесётся не так, как в Word: автор читает это до создания книги. */
  notices: string[];
}

const TITLE_CLASS = 'import-docx-title';

const STYLE_MAP = [
  `p[style-name='Title'] => h1.${TITLE_CLASS}:fresh`,
  `p[style-name='Название'] => h1.${TITLE_CLASS}:fresh`,
  "p[style-name='Subtitle'] => h3:fresh",
  "p[style-name='Подзаголовок'] => h3:fresh",
  "p[style-name='heading 1'] => h1:fresh",
  "p[style-name='heading 2'] => h2:fresh",
  "p[style-name='heading 3'] => h3:fresh",
  "p[style-name='Заголовок 1'] => h1:fresh",
  "p[style-name='Заголовок 2'] => h2:fresh",
  "p[style-name='Заголовок 3'] => h3:fresh",
  'u => u',
  'strike => s',
];

// mammoth читает выравнивание абзаца, но в HTML не переносит. Метка из области частного
// использования переживает любые styleMap (в том числе заголовки) и меняется на style после.
const ALIGN_MARK = '\uE000';
const ALIGN_CODES: Record<string, string> = { center: 'c', right: 'r', end: 'r', both: 'j' };
const ALIGN_NAMES: Record<string, string> = { c: 'center', r: 'right', j: 'justify' };
const ALIGNED_BLOCK_RE = new RegExp(`<(p|h[1-6])>((?:<a id="[^"]*"></a>)*)${ALIGN_MARK}([crj])`, 'g');

interface MammothParagraph { alignment?: string | null; numbering?: unknown; children: unknown[] }
/** `mammoth.transforms` есть в пакете, но не в его типах. */
interface MammothTransforms {
  transforms: { paragraph: (fn: (p: MammothParagraph) => MammothParagraph) => (element: unknown) => unknown };
}

function markAlignment(p: MammothParagraph): MammothParagraph {
  const code = p.numbering ? undefined : ALIGN_CODES[p.alignment ?? ''];
  if (!code) return p;
  const mark = { type: 'run', children: [{ type: 'text', value: ALIGN_MARK + code }] };
  return { ...p, children: [mark, ...p.children] };
}

function applyAlignment(html: string): string {
  return html
    .replace(ALIGNED_BLOCK_RE, (_, tag: string, anchors: string, code: string) => `<${tag} style="text-align: ${ALIGN_NAMES[code]}">${anchors}`)
    .replace(new RegExp(`${ALIGN_MARK}[crj]`, 'g'), '');
}

const NOTE_REFS = 'a[id^="footnote-ref-"], a[id^="endnote-ref-"]';
const NOTE_BACKLINKS = 'a[href^="#footnote-ref-"], a[href^="#endnote-ref-"]';

/** Содержимое блока по строке на абзац: пункты списка иначе слипаются без пробелов. */
function blockLines(block: Element): (Node | string)[][] {
  if (block.tagName === 'UL' || block.tagName === 'OL') {
    return Array.from(block.children).flatMap((li, i) => {
      const nested = Array.from(li.children).filter((c) => c.matches('ul, ol'));
      for (const list of nested) list.remove();
      const marker = block.tagName === 'OL' ? `${i + 1}. ` : '• ';
      const own = li.textContent?.trim() ? [[marker, ...Array.from(li.childNodes)]] : [];
      return [...own, ...nested.flatMap(blockLines)];
    });
  }
  return [Array.from(block.childNodes)];
}

/**
 * Таблиц в редакторе нет: каждая строка становится абзацем с ячейками через « | », иначе не видно,
 * что с чем стояло в строке. Если текст есть только в одной ячейке (рамка вокруг главы, картинка
 * с подписью) или в одной ячейке стоит заголовок (по нему делят на главы), склеивать нельзя — содержимое
 * остаётся своими абзацами и заголовками, ячейка с заголовком первой: номер главы рядом с ним не должен
 * уехать в предыдущую главу. Заголовки в нескольких ячейках — это шапка таблицы данных.
 */
function flattenTables(doc: Document) {
  // Вложенные — первыми: к разбору внешней ячейки в ней уже только абзацы.
  for (const table of Array.from(doc.body.querySelectorAll('table')).reverse()) {
    const out: Element[] = [];
    for (const tr of Array.from(table.querySelectorAll('tr'))) {
      const cells = Array.from(tr.children);
      const hasText = (cell: Element) => !!cell.textContent?.trim();
      const titled = cells.filter((c) => Array.from(c.querySelectorAll('h1, h2, h3, h4, h5, h6')).some(hasText));
      if (cells.filter(hasText).length < 2 || titled.length === 1) {
        const kept = cells.filter((c) => hasText(c) || c.querySelector('img'));
        const ordered = titled.length === 1 ? [...titled, ...kept.filter((c) => c !== titled[0])] : kept;
        out.push(...ordered.flatMap((c) => Array.from(c.children)));
        continue;
      }
      const row = doc.createElement('p');
      cells.forEach((cell, i) => {
        if (i) row.append(' | ');
        const lines = Array.from(cell.children).flatMap(blockLines).filter((line) => line.length);
        lines.forEach((line, j) => row.append(...(j ? [' '] : []), ...line));
      });
      out.push(row);
    }
    table.replaceWith(...out);
  }
}

/**
 * Mammoth складывает все сноски списком в конец документа, и после разбивки они оказывались
 * в последней главе. Переносим каждую сразу за абзац со ссылкой на неё.
 */
function placeFootnotes(doc: Document) {
  for (const block of Array.from(doc.body.children)) {
    let after: Element = block;
    for (const ref of Array.from(block.querySelectorAll(NOTE_REFS))) {
      const note = doc.getElementById((ref.getAttribute('href') ?? '').slice(1));
      if (!note) continue;
      for (const back of Array.from(note.querySelectorAll(NOTE_BACKLINKS))) back.remove();
      let number: string | null = ref.textContent;
      for (const part of Array.from(note.children)) {
        // Картинка встаёт отдельным блоком у ссылки: абзац из одной картинки иначе пропадал.
        const images = Array.from(part.querySelectorAll('img'));
        for (const img of images) img.remove();
        for (const line of blockLines(part)) {
          const p = doc.createElement('p');
          p.append(...line);
          if (!p.textContent?.trim()) continue;
          if (number) {
            if (p.firstChild?.nodeType === Node.TEXT_NODE) p.firstChild.textContent = p.firstChild.textContent!.trimStart();
            const sup = doc.createElement('sup');
            sup.textContent = number;
            p.prepend(sup, ' ');
            number = null;
          }
          p.prepend(FOOTNOTE_MARK);
          after.after(p);
          after = p;
        }
        for (const img of images) {
          after.after(img);
          after = img;
        }
      }
      const list = note.parentElement;
      note.remove();
      if (list && !list.children.length) list.remove();
    }
  }
}

function restructure(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Таблицы — до сносок: сноска из ячейки встаёт за своей строкой, а не за всей таблицей.
  flattenTables(doc);
  placeFootnotes(doc);
  return doc.body.innerHTML;
}

const NOTICE_CHECKS: [RegExp, string][] = [
  [/<w:tbl[ >]/, 'Таблицы станут обычным текстом: каждая строка таблицы — одна строка, ячейки разделит вертикальная черта.'],
  [/<w:(?:ins|del|moveFrom|moveTo) [^>]*w:author=/, 'Правки из режима рецензирования будут приняты: вставленное останется, удалённое пропадёт.'],
  [/<w:(?:footnote|endnote)Reference /, 'Сноски переедут в конец своих глав, под подзаголовок «Примечания».'],
  [/<w:commentReference /, 'Комментарии из Word не переносятся.'],
];

async function readNotices(zip: JSZip): Promise<string[]> {
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? '';
  return NOTICE_CHECKS.filter(([re]) => re.test(xml)).map(([, message]) => message);
}

/** Имя, которое Word и конвертеры ставят сами: на обложке книги ему не место. */
const DEFAULT_AUTHOR = /^(?:un-?named|unknown|user|admin|administrator|author|автор|пользователь|администратор|(?:microsoft )?office user|пользователь (?:windows|microsoft office)|windows user|python-docx|apache poi|docx4j)$/i;

/** Название, автор и метка Студии из docProps/core.xml — mammoth их не отдаёт. */
async function readCoreProps(zip: JSZip): Promise<{ title: string | null; author: string | null; ownExport: boolean }> {
  try {
    const xml = await zip.file('docProps/core.xml')?.async('string');
    if (!xml) return { title: null, author: null, ownExport: false };
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const get = (name: string) => {
      const el = Array.from(doc.getElementsByTagName('*')).find((e) => e.localName === name);
      return (el?.textContent ?? '').trim() || null;
    };
    const author = get('creator');
    return { title: get('title'), author: author && DEFAULT_AUTHOR.test(author) ? null : author, ownExport: get('keywords') === OWN_EXPORT_MARK };
  } catch {
    return { title: null, author: null, ownExport: false };
  }
}

function nodeBufferInput(buf: ArrayBuffer): { buffer?: never } {
  const B = (globalThis as unknown as { Buffer?: { from(b: ArrayBuffer): never } }).Buffer;
  return B ? { buffer: B.from(buf) } : {};
}

export async function parseDocx(buf: ArrayBuffer): Promise<DocxResult> {
  const images: ImportImages = new Map();
  let imageCount = 0;
  const { default: mammoth } = await import('mammoth');
  // Битый zip не повод падать здесь: mammoth ниже скажет об этом сам.
  const zip = await JSZip.loadAsync(buf).catch(() => new JSZip());
  const [props, notices, result] = await Promise.all([
    readCoreProps(zip),
    readNotices(zip),
    mammoth.convertToHtml(
      // Браузерная сборка mammoth читает arrayBuffer; node-сборка (vitest) — только buffer.
      { arrayBuffer: buf, ...nodeBufferInput(buf) },
      {
        styleMap: STYLE_MAP,
        transformDocument: (mammoth as unknown as MammothTransforms).transforms.paragraph(markAlignment),
        // Пустые абзацы нужны нам: подряд идущие — разрыв сцены (normalizeImportHtml решает сам).
        ignoreEmptyParagraphs: false,
        // Картинка — метка в HTML, байты — в images: в Storage они уйдут при создании книги.
        convertImage: mammoth.images.imgElement(async (image) => {
          const id = `img${++imageCount}`;
          try {
            // read() без кодировки в браузерной сборке требует Buffer — его там нет, mammoth молча теряет картинку.
            const bin = atob(await image.read('base64'));
            images.set(id, { bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)), mime: image.contentType });
          } catch {
            // Внешняя ссылка (r:link): байтов нет, но метка остаётся — так картинка попадёт в счётчик пропущенных.
          }
          return { src: '', [IMPORT_IMAGE_ATTR]: id };
        }),
      },
    ),
  ]);
  const titleTag = `<h1 class="${TITLE_CLASS}">`;
  const hasTitlePage = result.value.includes(titleTag);
  const html = result.value.replaceAll(titleTag, '<h1>');
  return { ...props, hasTitlePage, html: restructure(applyAlignment(html)), images, notices };
}
