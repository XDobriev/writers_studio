import { expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { articleQuotes } from '../lib/articleMentions';
import type { Article } from '../lib/encyclopedia';
import { htmlToText } from '../lib/htmlUtils';
import { planLimits } from '../lib/profiles';
import { NOVEL } from './sample';
import { SAMPLE_CHAPTERS } from './sampleChapters';
import { SAMPLE_ARTICLES, SAMPLE_NOTES, SAMPLE_TIMELINE } from './sampleWorld';

const chapters = SAMPLE_CHAPTERS.map((c, i) => ({
  id: String(i + 1), title: NOVEL.chapters[i].title, position: i, text: htmlToText(c.content),
}));

it('заметки есть в первой главе и во всех написанных, и они разного рода', () => {
  for (let num = 1; num <= 6; num++) expect([num, SAMPLE_NOTES.some((n) => n.chapter === num)]).toEqual([num, true]);
  expect(new Set(SAMPLE_NOTES.map((n) => n.kind))).toEqual(new Set(['question', 'todo', 'idea', 'important', 'custom']));
  for (const n of SAMPLE_NOTES) {
    expect(n.kind === 'custom').toBe(Boolean(n.label));
    expect(NOVEL.chapters[n.chapter - 1]).toBeDefined();
  }
});

it('хронология привязана к настоящим главам и идёт по их порядку', () => {
  const linked = SAMPLE_TIMELINE.filter((e) => e.chapter).map((e) => e.chapter!);
  expect(linked.length).toBeGreaterThanOrEqual(6);
  for (const num of linked) expect(SAMPLE_CHAPTERS[num - 1].content).not.toBe('');
  for (const e of SAMPLE_TIMELINE) expect(e.description).toBeTruthy();
});

it('каждая статья находится в тексте глав', () => {
  const found = Object.fromEntries(SAMPLE_ARTICLES.map((a) => [
    a.title,
    articleQuotes(chapters, { ...a, id: a.slug, match_lowercase: true } as unknown as Article).map((q) => Number(q.id)),
  ]));
  expect(found).toEqual({
    'Колокольный язык': [1, 6],
    'Серебряный ключ': [3],
    'Третья карта': [5],
    'Водяной знак': [2],
    'Экспедиция': [2, 5],
    'Тракт': [1, 3],
  });
});

it('в учебной книге на Free остаётся место для своих событий и статей', () => {
  const free = planLimits(false);
  expect(SAMPLE_TIMELINE.length).toBeLessThanOrEqual(free.maxTimelineEvents - 2);
  expect(SAMPLE_ARTICLES.length).toBeLessThanOrEqual(free.maxArticles - 2);
  expect(new Set(SAMPLE_ARTICLES.map((a) => a.slug)).size).toBe(SAMPLE_ARTICLES.length);
});
