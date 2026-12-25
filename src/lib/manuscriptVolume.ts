import { PRO_IMPORT_FORMATS, parseManuscript } from './importManuscript';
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
  chapters: MeasuredChapter[];
  chars: number;
  words: number;
}

/** Большая рукопись считается секунды: между шагами даём странице отрисоваться. */
const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));
const flat = (text: string) => text.replace(/\s+/g, ' ');

export async function measureManuscript(file: File): Promise<MeasuredManuscript> {
  const parsed = await parseManuscript(await file.arrayBuffer(), file.name);
  await yieldToMain();
  const { defaultMode } = analyzeSplits(parsed.units, parsed.title);
  await yieldToMain();
  // Главе без названия студия подставляет своё («Глава 1»). В объём входят только названия из файла.
  const source = flat(parsed.units.map((u) => `${u.title ?? ''} ${u.html.replace(/<[^>]+>/g, ' ')}`).join(' '));
  const split = splitManuscript(parsed.units, defaultMode, parsed.title);
  // Например, EPUB из одних картинок или DOCX с пустыми строками.
  if (!split.length) throw new Error('В файле не найден текст.');
  await yieldToMain();
  const chapters = split.map((c) => ({
    title: c.title,
    html: sanitizeChapterHtml(c.html),
    chars: countChars(c.html) + (source.includes(flat(c.title)) ? c.title.length : 0),
    words: countWords(c.html),
  }));
  return {
    title: parsed.title,
    needsPro: PRO_IMPORT_FORMATS.includes(parsed.format),
    chapters,
    chars: chapters.reduce((sum, c) => sum + c.chars, 0),
    words: chapters.reduce((sum, c) => sum + c.words, 0),
  };
}
