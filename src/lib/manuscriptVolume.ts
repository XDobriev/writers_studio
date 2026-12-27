import { PRO_IMPORT_FORMATS, readManuscript } from './importManuscript';
import { FOOTNOTE_MARK } from './importSanitize';
import { analyzeSplits, splitManuscript } from './importSplit';
import { sanitizeChapterHtml } from './sanitizeChapter';
import { countChars, countWords } from './textCount';

// Объём рукописи по главам для калькулятора. Разбор и деление те же, что при импорте в книгу,
// поэтому человек видит здесь ровно те главы, которые потом получит. Грузить лениво.

export interface MeasuredChapter {
  title: string;
  /** Очищено для показа. */
  html: string;
  chars: number;
  words: number;
}

export interface MeasuredManuscript {
  title: string;
  /** Посчитать можно любой формат, перенести в книгу FB2 и EPUB — только на Pro. */
  needsPro: boolean;
  /** Есть сноски Word: они вошли в объём, а Word по умолчанию может показывать число без них. */
  hasNotes: boolean;
  chapters: MeasuredChapter[];
  chars: number;
  words: number;
}

/** Большая рукопись считается секунды: между шагами даём странице отрисоваться. */
const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));
const flat = (text: string) => text.replace(/\s+/g, ' ');

/** Текст файла без разметки, абзац за абзацем: по нему видно, какие названия глав написал автор. */
function plainText(html: string): string {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = html;
  return Array.from(doc.body.children, (el) => el.textContent ?? '').join(' ');
}

// Импорт сам дописывает к сноскам Word подзаголовок, скобки вокруг номера и пробел после него.
const NOTES_HEADING_RE = /<h3>Примечания<\/h3>(?=<p[^>]*><sup>\[)/;
const NOTE_START_RE = /(<p[^>]*>)<sup>\[(\d+)\]<\/sup> /g;
const NOTE_NUMBER_RE = /<sup>\[(\d+)\]<\/sup>/g;

export async function measureManuscript(file: File): Promise<MeasuredManuscript> {
  const parsed = await readManuscript(file);
  await yieldToMain();
  const { defaultMode } = analyzeSplits(parsed.units, parsed.title);
  await yieldToMain();
  const hasNotes = parsed.units.some((u) => u.html.includes(FOOTNOTE_MARK));
  // Главе без названия студия подставляет своё («Глава 1»). В объём входят только названия из файла.
  // Рукопись одной главой: её заголовок, если он был, остался в тексте и уже посчитан.
  const source = defaultMode === 'single'
    ? ''
    : flat(parsed.units.map((u) => `${u.title ?? ''} ${plainText(u.html)}`).join(' '));
  const split = splitManuscript(parsed.units, defaultMode, parsed.title);
  // Например, EPUB из одних картинок или DOCX с пустыми строками.
  if (!split.length) throw new Error('В файле не найден текст.');
  await yieldToMain();
  const chapters = split.map((c) => {
    const title = source.includes(flat(c.title)) ? c.title : '';
    const body = hasNotes ? c.html.replace(NOTES_HEADING_RE, '') : c.html;
    return {
      title: c.title,
      html: sanitizeChapterHtml(c.html),
      chars: title.length + countChars(hasNotes ? body.replace(NOTE_START_RE, '$1$2').replace(NOTE_NUMBER_RE, '$1') : body),
      words: countWords(title) + countWords(hasNotes ? body.replace(NOTE_NUMBER_RE, '') : body),
    };
  });
  return {
    title: parsed.title,
    needsPro: PRO_IMPORT_FORMATS.includes(parsed.format),
    hasNotes,
    chapters,
    chars: chapters.reduce((sum, c) => sum + c.chars, 0),
    words: chapters.reduce((sum, c) => sum + c.words, 0),
  };
}
