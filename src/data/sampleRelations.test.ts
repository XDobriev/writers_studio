import { expect, it } from 'vitest';
import { htmlToText } from '../lib/htmlUtils';
import { findMentionedCharacters } from '../lib/characterMatching';
import { EXAMPLE_HISTORY } from './calculatorExample';
import { SAMPLE_CHAPTERS } from './sampleChapters';
import { SAMPLE_CHARACTERS } from './sampleCharacters';
import { INEY_LETO_HISTORY, relationLabels, SAMPLE_RELATIONSHIPS } from './sampleRelations';

const cast = SAMPLE_CHARACTERS.map((c) => ({ id: c.name, name: c.name, aliases: [] }));

it('отношения меняются только в написанных главах, где названы оба героя, и по порядку', () => {
  for (const { from, to, history } of SAMPLE_RELATIONSHIPS) {
    expect(history.map((h) => h.chapter)).toEqual([...history.map((h) => h.chapter)].sort((a, b) => a - b));
    for (const { chapter, note } of history) {
      const text = htmlToText(SAMPLE_CHAPTERS[chapter - 1].content);
      expect([chapter, text.length > 0, note.length > 0]).toEqual([chapter, true, true]);
      expect(findMentionedCharacters(text, cast)).toEqual(expect.arrayContaining([from, to]));
    }
  }
});

it('у каждой пары одна запись, и герои в ней разные', () => {
  const pairs = SAMPLE_RELATIONSHIPS.map(({ from, to }) => [from, to].sort().join(' / '));
  expect(new Set(pairs).size).toBe(pairs.length);
  for (const { from, to } of SAMPLE_RELATIONSHIPS) expect(from).not.toBe(to);
});

it('примеры на других страницах берут те же главы', () => {
  expect(INEY_LETO_HISTORY.map((h) => h.chapter)).toEqual([3, 5, 6]);
  expect(EXAMPLE_HISTORY.map((h) => h.chapter)).toEqual([3, 5, 6]);
});

it('при перестановке пары подписи переезжают вместе с героями', () => {
  const state = { fromSees: 'Наставник', toSees: 'Ученица' };
  expect(relationLabels(state, false)).toEqual({ label_a: 'Наставник', label_b: 'Ученица', is_secret: false });
  expect(relationLabels(state, true)).toEqual({ label_a: 'Ученица', label_b: 'Наставник', is_secret: false });
});
