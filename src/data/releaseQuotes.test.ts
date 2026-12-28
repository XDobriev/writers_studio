import { expect, it } from 'vitest';
import { ARTICLE_QUOTE, ARTICLE_WORD, OFFLINE_QUOTE, REPLACE, REPLACE_QUOTES } from './releaseQuotes';
import { SAMPLE_CHAPTERS } from './sampleChapters';

/** Текст главы без разметки: в первой главе есть показательная правка, удалённое слово не в счёт. */
const chapter = (num: number) => SAMPLE_CHAPTERS[num - 1].content.replace(/<del[\s\S]*?<\/del>/g, '').replace(/<\/p>/g, '\n').replace(/<[^>]+>/g, '');

it('отрывки в примерах дословно взяты из учебной книги', () => {
  const { before, after, rest } = ARTICLE_QUOTE;
  expect(chapter(ARTICLE_QUOTE.chapter)).toContain(before + ARTICLE_WORD + after);
  for (const line of rest) expect(chapter(ARTICLE_QUOTE.chapter)).toContain(line);
  for (const q of REPLACE_QUOTES) expect(chapter(q.chapter), `глава ${q.chapter}`).toContain(q.before + REPLACE.from + q.after);
  for (const p of OFFLINE_QUOTE.paragraphs) expect(chapter(OFFLINE_QUOTE.chapter)).toContain(p);
});
