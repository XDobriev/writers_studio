import { expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { demoCharacters, demoLocations, demoMembers } from '../lib/demoCast';
import { htmlToText } from '../lib/htmlUtils';
import { locationChapters } from '../lib/locationMentions';
import { TYPE_GLYPHS } from '../lib/locations';
import { LANDING_CAST, LANDING_PLACES } from './landingPlaces';
import { SAMPLE_CHAPTERS } from './sampleChapters';

const plain = (html: string) => htmlToText(html);

it('главы мест на лендинге совпадают с тем, что находит студия в текстах учебной книги', () => {
  const places = demoLocations('b', 'u');
  const found = locationChapters(
    SAMPLE_CHAPTERS.map((c, i) => ({ id: String(i + 1), title: '', position: i, text: plain(c.content) })), places,
  );
  for (const place of LANDING_PLACES) {
    const loc = places.find((l) => l.name === place.name)!;
    expect([place.name, place.chapters]).toEqual([place.name, found.get(loc.id)!.map((c) => Number(c.id))]);
    expect(place.glyph).toBe(TYPE_GLYPHS[loc.type]);
  }
});

it('герои глав на лендинге совпадают с составом глав в демо', () => {
  const heroes = demoCharacters('b', 'u');
  for (const [num, names] of Object.entries(LANDING_CAST)) {
    const members = demoMembers(heroes, SAMPLE_CHAPTERS[Number(num) - 1].content).map((m) => m.characters!.name.split(' ')[0]);
    expect([num, names.split(', ')]).toEqual([num, members]);
  }
});
