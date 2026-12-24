import { countWords } from './textCount';
import { IMPORT_IMAGE_ATTR } from './importImages';
import { copyAlign, finalizeChapterHtml, FOOTNOTE_MARK } from './importSanitize';

// Разбивка импортированной рукописи на главы. Три способа:
//  - headings: по заголовкам (h1/h2 в DOCX/MD/EPUB, секции FB2) и границам файлов EPUB;
//  - pattern: по строкам «Глава 1», «Глава первая», «ГЛАВА IV», «Часть», «Пролог», «Эпилог»;
//  - single: одной главой.

/** Кусок исходника. У EPUB — файл из spine, у FB2 — секция верхнего уровня, у остальных — весь файл. */
export interface ImportUnit {
  html: string;
  /** Подсказка названия (пункт оглавления EPUB). */
  title?: string;
  /** Выгружено самой Студией: пустая глава остаётся главой. */
  ownExport?: boolean;
  /** Наличие титульного листа в DOCX Студии; у остальных форматов не задано. */
  ownDocxTitlePage?: boolean;
}

export interface ImportedChapter {
  title: string;
  html: string;
  words: number;
}

export type SplitMode = 'headings' | 'pattern' | 'single';

const MAX_TITLE = 200;

const ORDINAL_STEMS = [
  'перв', 'втор', 'трет', 'четв[её]рт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят',
  'одиннадцат', 'двенадцат', 'тринадцат', 'четырнадцат', 'пятнадцат', 'шестнадцат',
  'семнадцат', 'восемнадцат', 'девятнадцат', 'двадцат', 'тридцат', 'сороков', 'пятидесят',
  'шестидесят', 'семидесят', 'восьмидесят', 'девяност', 'сот',
].join('|');
const TENS = 'двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто|сто';
const CARDINALS = 'один|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|одиннадцать|двенадцать';
const NUM_WORD = `(?:(?:${TENS})\\s+)?(?:(?:${ORDINAL_STEMS})(?:ая|ой|ий|ый|ье|ое|ья|ей)|${CARDINALS})|(?:${TENS})`;
const ENG_NUM = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const BOUNDARY = '(?=$|[\\s.,:;!?)\\]»"—–-])';

const CHAPTER_RE = new RegExp(
  `^[\\s«"]*(?:(?:глава|часть|книга|том|chapter|part|book)\\s*(?:№\\s*)?(?:\\d{1,4}|[ivxlcdm]{1,8}|${NUM_WORD}|${ENG_NUM})${BOUNDARY}`
  + `|(?:пролог|эпилог|интерлюдия|послесловие|предисловие|prologue|epilogue|interlude)${BOUNDARY})`,
  'iu',
);

/** Строка — заголовок главы («Глава 1. Встреча», «ГЛАВА ПЕРВАЯ», «Пролог»), а не фраза из текста. */
export function isChapterLine(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 120) return false;
  const m = t.match(CHAPTER_RE);
  if (!m) return false;
  // «Глава 1 называлась странно, и он перевернул страницу» — уже предложение, не заголовок.
  const rest = t.slice(m[0].length).trim();
  return rest.split(/\s+/).filter(Boolean).length <= 12;
}

function cleanTitle(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
}

function normalizeForCompare(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function unitElements(html: string): HTMLElement[] {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = html;
  return Array.from(doc.body.children) as HTMLElement[];
}

function headingLevel(el: HTMLElement): number {
  const m = el.tagName.match(/^H([1-6])$/);
  return m ? Number(m[1]) : 0;
}

/** На каких уровнях заголовков резать. Пусто — заголовков для разбивки нет. */
function chooseSplitLevels(units: ImportUnit[]): number[] {
  const counts = [0, 0, 0, 0];
  const h2Texts: string[] = [];
  for (const u of units) {
    for (const el of unitElements(u.html)) {
      const l = headingLevel(el);
      if (l >= 1 && l <= 3) counts[l]++;
      if (l === 2) h2Texts.push(el.textContent ?? '');
    }
  }
  const [, c1, c2, c3] = counts;
  const ownDocxTitlePage = units[0]?.ownDocxTitlePage;
  if (ownDocxTitlePage !== undefined && c1 === (ownDocxTitlePage ? 2 : 1)) return [1];
  const h2Chapters = h2Texts.filter(isChapterLine).length;
  // «Часть» — h1, «Глава» — h2: режем по обоим (пустая часть станет подзаголовком первой главы).
  if (c1 >= 2 && c2 >= 2 && h2Chapters >= c2 / 2) return [1, 2];
  if (c1 >= 2) return [1];
  if (c2 >= 1) return [1, 2];
  if (c3 >= 2) return [1, 2, 3];
  if (c1 === 1) return [1];
  return [];
}

interface Chunk {
  title?: string;
  /** Название взято из заголовка в тексте (а не из подсказки/номера). */
  fromHeading: boolean;
  nodes: HTMLElement[];
  ownExport?: boolean;
}

function hasText(nodes: HTMLElement[]): boolean {
  return nodes.some((n) => (n.textContent ?? '').trim());
}

const IMPORT_IMAGE = `img[${IMPORT_IMAGE_ATTR}]`;

function chunkElements(
  els: HTMLElement[],
  isBoundary: (el: HTMLElement) => boolean,
  startTitle?: string,
): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Chunk = { title: startTitle, fromHeading: false, nodes: [] };
  for (const el of els) {
    if (isBoundary(el)) {
      chunks.push(cur);
      cur = { title: cleanTitle(el.textContent ?? ''), fromHeading: true, nodes: [] };
    } else {
      cur.nodes.push(el);
    }
  }
  chunks.push(cur);
  return chunks;
}

const TOC_HEADING_RE = /^(оглавление|содержание)$/i;

/** Строка для сравнения с оглавлением: без номера страницы, который дописывает Word. */
function tocKey(text: string): string {
  return normalizeForCompare(text.trim().replace(/(\t|\.{2,}|…)[\s.…]*\d+$/, ''));
}

/** Строки оглавления: каждая повторяется дальше, в самой книге. Началом главы они не считаются. */
function tocEntries(els: HTMLElement[]): Set<HTMLElement> {
  const found = new Set<HTMLElement>();
  const at = els.findIndex((el) => TOC_HEADING_RE.test((el.textContent ?? '').trim()));
  if (at < 0) return found;
  const rest = els.slice(at + 1)
    .map((el) => ({ el, key: tocKey(el.textContent ?? '') }))
    .filter((x) => x.key);
  const total = new Map<string, number>();
  for (const { key } of rest) total.set(key, (total.get(key) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const { el, key } of rest) {
    const n = seen.get(key) ?? 0;
    // Половина повторов названия — в оглавлении, половина — в тексте.
    // Заголовок — уже сама книга: в оглавлении лежат обычные абзацы.
    if (headingLevel(el) || n >= Math.floor(total.get(key)! / 2)) break;
    seen.set(key, n + 1);
    found.add(el);
  }
  return found;
}

/**
 * Титульный лист с оглавлением (так выгружает DOCX сама Студия): пара строк об авторе, «Оглавление»
 * и только названия следующих глав. Всё до него — обложка и карта.
 */
function dropTitlePage(chunks: Chunk[], bookTitle: string): Chunk[] {
  const at = chunks.findIndex((c) => hasText(c.nodes));
  const page = chunks[at];
  if (!page || (page.title && normalizeForCompare(page.title) !== normalizeForCompare(bookTitle))) return chunks;
  const lines = page.nodes.map((n) => (n.textContent ?? '').trim()).filter(Boolean);
  const toc = lines.findIndex((l) => TOC_HEADING_RE.test(l));
  if (toc < 0 || toc > 2) return chunks;
  const later = new Set(chunks.slice(at + 1).map((c) => normalizeForCompare(c.title ?? '')));
  const entries = lines.slice(toc + 1);
  const isToc = entries.length > 0 && entries.every((e) => later.has(tocKey(e)));
  return isToc ? chunks.slice(at + 1) : chunks;
}

/**
 * Кусок без текста и иллюстраций не становится пустой главой: его заголовок
 * переезжает подзаголовком в начало следующей главы. Свой экспорт — исключение: там пустая глава настоящая.
 * Кусок до первой границы без названия, совпадающий с названием книги, — титульный лист, выбрасываем.
 */
function mergeChunks(source: Chunk[], bookTitle: string): Chunk[] {
  let chunks = dropTitlePage(source, bookTitle);
  // Картинки перед первым заголовком своего файла — обложка и карта, а не глава.
  if (chunks[0]?.ownExport && !chunks[0].title && !hasText(chunks[0].nodes) && chunks.some((c) => c.fromHeading)) {
    chunks = chunks.slice(1);
  }
  const out: Chunk[] = [];
  let carry: string[] = [];
  const doc = document.implementation.createHTMLDocument('');
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const isLast = i === chunks.length - 1;
    const hasImages = c.nodes.some((node) => node.matches(IMPORT_IMAGE) || node.querySelector(IMPORT_IMAGE));
    if (!hasImages && !hasText(c.nodes)) {
      if (c.fromHeading && c.title) {
        if (isLast || c.ownExport) {
          // Пустая глава своего файла — настоящая; чужой последний заголовок без текста тоже не теряем.
          out.push({ ...c, nodes: carryNodes(doc, carry) });
          carry = [];
        } else carry.push(c.title);
      }
      continue;
    }
    if (!hasImages && !c.title && !c.fromHeading && out.length === 0 && carry.length === 0) {
      const text = c.nodes.map((n) => n.textContent ?? '').join(' ');
      if (normalizeForCompare(text) === normalizeForCompare(bookTitle)) continue;
    }
    out.push({ ...c, nodes: [...carryNodes(doc, carry), ...c.nodes] });
    carry = [];
  }
  return out;
}

function carryNodes(doc: Document, titles: string[]): HTMLElement[] {
  return titles.map((t) => {
    const h = doc.createElement('h2');
    h.textContent = t;
    return h;
  });
}

/** Текст главы, за ним — её сноски (абзацы с меткой, см. FOOTNOTE_MARK). */
function chapterHtml(nodes: HTMLElement[]): string {
  const isNote = (n: HTMLElement) => !!n.textContent?.startsWith(FOOTNOTE_MARK);
  const html = (list: HTMLElement[]) => list.map((n) => n.outerHTML).join('');
  const text = finalizeChapterHtml(html(nodes.filter((n) => !isNote(n))));
  const notes = nodes.filter(isNote);
  return notes.length ? `${text}<h3>Примечания</h3>${html(notes).replaceAll(FOOTNOTE_MARK, '')}` : text;
}

function toChapters(chunks: Chunk[]): ImportedChapter[] {
  const anyTitled = chunks.some((c) => c.title);
  return chunks.map((c, i) => {
    const html = chapterHtml(c.nodes);
    return {
      title: c.title || (anyTitled && chunks.length > 1 ? 'Без названия' : `Глава ${i + 1}`),
      html,
      words: countWords(html),
    };
  });
}

export function splitManuscript(units: ImportUnit[], mode: SplitMode, bookTitle: string): ImportedChapter[] {
  if (mode === 'single') {
    const html = units.map((u) => u.html).join('');
    const chunks = mergeChunks([{ fromHeading: false, nodes: unitElements(html) }], bookTitle);
    const chapters = toChapters(chunks);
    return chapters.length ? [{ ...chapters[0], title: 'Глава 1' }] : [];
  }
  if (mode === 'pattern') {
    const els = unitElements(units.map((u) => u.html).join(''));
    const toc = tocEntries(els);
    const isBoundary = (el: HTMLElement) =>
      !toc.has(el) && (el.tagName === 'P' || headingLevel(el) > 0) && isChapterLine(el.textContent ?? '');
    return toChapters(mergeChunks(chunkElements(els, isBoundary), bookTitle));
  }
  const levels = new Set(chooseSplitLevels(units));
  const isBoundary = (el: HTMLElement) => levels.has(headingLevel(el));
  const chunks: Chunk[] = [];
  for (const u of units) {
    const parts = chunkElements(unitElements(u.html), isBoundary, u.title ? cleanTitle(u.title) : undefined);
    chunks.push(...parts.map((c) => ({ ...c, ownExport: u.ownExport })));
  }
  // Файл EPUB/секция без заголовка, но начинается строкой «Глава 7» — это и есть название.
  for (const c of chunks) {
    if (c.fromHeading) continue;
    const first = c.nodes.find((n) => (n.textContent ?? '').trim());
    if (first && (first.tagName === 'P' || headingLevel(first) > 0) && isChapterLine(first.textContent ?? '')) {
      c.title = cleanTitle(first.textContent ?? '');
      c.fromHeading = true;
      c.nodes = c.nodes.filter((n) => n !== first);
    }
  }
  return toChapters(mergeChunks(chunks, bookTitle));
}

export interface SplitOption {
  mode: SplitMode;
  count: number;
  available: boolean;
}

/** Сколько глав даёт каждый способ; по умолчанию — первый, давший больше одной главы. */
export function analyzeSplits(units: ImportUnit[], bookTitle: string): { options: SplitOption[]; defaultMode: SplitMode } {
  // В своём файле заголовок — это глава, даже единственная: иначе её название пропадёт.
  const ownExport = units.some((u) => u.ownExport);
  const options: SplitOption[] = (['headings', 'pattern', 'single'] as const).map((mode) => {
    const count = splitManuscript(units, mode, bookTitle).length;
    const min = mode === 'headings' && ownExport ? 1 : 2;
    return { mode, count, available: mode === 'single' || count >= min };
  });
  const best = options.find((o) => o.mode !== 'single' && o.available);
  return { options, defaultMode: best?.mode ?? 'single' };
}

export interface JoinedChapter extends ImportedChapter {
  /** Индексы исходных глав, склеенных в эту: first..last. */
  first: number;
  last: number;
}

/**
 * Ручная склейка в предпросмотре: joins — индексы глав, приклеенных к предыдущей.
 * Название приклеенной главы остаётся подзаголовком, чтобы не потерять текст автора.
 */
export function joinChapters(chapters: ImportedChapter[], joins: ReadonlySet<number>): JoinedChapter[] {
  const out: JoinedChapter[] = [];
  const doc = document.implementation.createHTMLDocument('');
  chapters.forEach((c, i) => {
    const prev = out[out.length - 1];
    if (!prev || !joins.has(i)) {
      out.push({ ...c, first: i, last: i });
      return;
    }
    const h = doc.createElement('h2');
    h.textContent = c.title;
    prev.html += h.outerHTML + c.html;
    // Пересчитываем по итоговому HTML, чтобы words совпадал с countWords(prev.html)
    // и при первой правке в редакторе не возникал ложный скачок счётчика слов.
    prev.words = countWords(prev.html);
    prev.last = i;
  });
  return out;
}

/**
 * Ручное объединение конкретной главы с предыдущей:
 * - Текст приклеиваемой главы добавляется к предыдущей
 * - Название приклеиваемой главы становится подзаголовком <h2>
 * - Слова пересчитываются через countWords
 * - При недопустимом индексе (<= 0 или >= chapters.length) возвращает немодифицированную копию
 */
export function mergeChapterWithPrevious(
  chapters: ImportedChapter[],
  chapterIndex: number,
): ImportedChapter[] {
  if (chapterIndex <= 0 || chapterIndex >= chapters.length) {
    return [...chapters];
  }

  const out: ImportedChapter[] = [];
  const doc = document.implementation.createHTMLDocument('');

  for (let i = 0; i < chapters.length; i++) {
    if (i === chapterIndex) {
      const prev = out[out.length - 1];
      const cur = chapters[i];
      const h = doc.createElement('h2');
      h.textContent = cur.title;
      const combinedHtml = finalizeChapterHtml(prev.html + h.outerHTML + cur.html);
      out[out.length - 1] = {
        title: prev.title,
        html: combinedHtml,
        words: countWords(combinedHtml),
      };
    } else {
      out.push({ ...chapters[i] });
    }
  }

  return out;
}

/**
 * Разделение главы на две по выбранному абзацу:
 * - Часть 1: абзацы от 0 до paragraphIndex - 1 (название сохраняется)
 * - Часть 2: абзацы от paragraphIndex до конца (название newTitle или суффикс)
 * - Количество слов пересчитывается для обеих частей
 * - Выбрасывает RangeError, если paragraphIndex выходит за границы [1, elements.length - 1]
 */
export function splitChapterByParagraph(
  chapter: ImportedChapter,
  paragraphIndex: number,
  newTitle?: string,
): [ImportedChapter, ImportedChapter] {
  let els = unitElements(chapter.html);
  if (els.length === 0 && chapter.html.trim()) {
    const lines = chapter.html.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const doc = document.implementation.createHTMLDocument('');
    els = lines.map((l) => {
      const p = doc.createElement('p');
      p.textContent = l;
      return p;
    });
  }
  if (paragraphIndex <= 0 || paragraphIndex >= els.length) {
    throw new RangeError(
      `Cannot split chapter: paragraphIndex ${paragraphIndex} out of bounds (1..${els.length - 1})`,
    );
  }

  const part1Els = els.slice(0, paragraphIndex);
  const part2Els = els.slice(paragraphIndex);

  const html1 = finalizeChapterHtml(part1Els.map((e) => e.outerHTML).join(''));
  const html2 = finalizeChapterHtml(part2Els.map((e) => e.outerHTML).join(''));

  const title2 = newTitle?.trim() || `${chapter.title} (продолжение)`;

  return [
    {
      title: chapter.title,
      html: html1,
      words: countWords(html1),
    },
    {
      title: title2,
      html: html2,
      words: countWords(html2),
    },
  ];
}

/**
 * Разделение главы по символьному смещению (charOffset):
 * - Находит элемент и позицию в тексте, соответствующую charOffset
 * - Если смещение попадает на границу абзацев, режет по границе
 * - Если смещение попадает внутрь абзаца, разделяет абзац на два
 * - Количество слов пересчитывается для обеих частей
 * - Выбрасывает RangeError при недопустимом charOffset
 */
export function splitChapterByCharOffset(
  chapter: ImportedChapter,
  charOffset: number,
  newTitle?: string,
): [ImportedChapter, ImportedChapter] {
  const els = unitElements(chapter.html);
  if (!els.length) {
    throw new RangeError('Cannot split empty chapter');
  }

  const textLengths = els.map((e) => (e.textContent ?? '').length);
  const totalLength = textLengths.reduce((acc, len) => acc + len, 0);

  if (charOffset <= 0 || charOffset >= totalLength) {
    throw new RangeError(
      `Cannot split chapter: charOffset ${charOffset} out of bounds (1..${totalLength - 1})`,
    );
  }

  const doc = document.implementation.createHTMLDocument('');
  let currentOffset = 0;
  const part1Els: HTMLElement[] = [];
  const part2Els: HTMLElement[] = [];

  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    const text = el.textContent ?? '';
    const start = currentOffset;
    const end = currentOffset + text.length;

    if (charOffset <= start) {
      part2Els.push(el);
    } else if (charOffset >= end) {
      part1Els.push(el);
    } else {
      // Смещение внутри текущего элемента
      const splitAt = charOffset - start;
      const textBefore = text.slice(0, splitAt).trimEnd();
      const textAfter = text.slice(splitAt).trimStart();

      const tag = el.tagName.toLowerCase();
      if (textBefore) {
        const el1 = doc.createElement(tag);
        el1.textContent = textBefore;
        copyAlign(el, el1);
        part1Els.push(el1);
      }
      if (textAfter) {
        const el2 = doc.createElement(tag);
        el2.textContent = textAfter;
        copyAlign(el, el2);
        part2Els.push(el2);
      }
    }
    currentOffset = end;
  }

  const html1 = finalizeChapterHtml(part1Els.map((e) => e.outerHTML).join(''));
  const html2 = finalizeChapterHtml(part2Els.map((e) => e.outerHTML).join(''));

  const title2 = newTitle?.trim() || `${chapter.title} (продолжение)`;

  return [
    {
      title: chapter.title,
      html: html1,
      words: countWords(html1),
    },
    {
      title: title2,
      html: html2,
      words: countWords(html2),
    },
  ];
}

export interface ChapterParagraphPreview {
  index: number;
  text: string;
}

/**
 * Извлекает краткие превью абзацев главы для предпросмотра и выбора места разрезки.
 */
export function getChapterParagraphPreviews(html: string): ChapterParagraphPreview[] {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = html;
  const els = Array.from(doc.body.children) as HTMLElement[];
  if (els.length > 0) {
    return els.map((el, i) => {
      const text = (el.textContent ?? '').trim();
      const fallback =
        el.tagName.toLowerCase() === 'hr'
          ? '— Разделитель сцен —'
          : el.tagName.toLowerCase() === 'img' || el.querySelector('img')
          ? '— Изображение —'
          : '— Пустой абзац —';
      return {
        index: i,
        text: text || fallback,
      };
    });
  }
  const plain = (doc.body.textContent ?? '').trim();
  if (!plain) return [];
  const parts = plain.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return parts.map((text, i) => ({
    index: i,
    text,
  }));
}
