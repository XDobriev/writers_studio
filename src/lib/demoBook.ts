// Учебная книга для /demo: те же строки, что отдала бы база, но собранные в браузере.
import { countWords, type ChapterMeta } from './chapters';
import type { Character } from './characters';
import type { ChapterMemberRow } from './crossrefs';
import type { CharacterRelationship, RelationshipEvent } from './relationships';
import type { Location } from './locations';
import type { LocationConnection } from './connections';
import type { Note } from './notes';
import type { TimelineEvent } from './timeline';
import type { Article } from './encyclopedia';
import type { Book } from './supabase';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';
import { NOVEL, SAMPLE_PROSE } from '../data/sample';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { SAMPLE_CHAPTERS, SAMPLE_POV_NAME } from '../data/sampleChapters';
import { relationLabels, SAMPLE_RELATIONSHIPS } from '../data/sampleRelations';
import { SAMPLE_ARTICLES, SAMPLE_NOTES, SAMPLE_TIMELINE } from '../data/sampleWorld';

const DEMO_TS = '2026-05-08T14:32:00Z';

// UUID, которых нет в базе: код рядом с рукописью ждёт именно такой формат id.
const demoId = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
export const DEMO_BOOK_ID = demoId(1);
const DEMO_USER_ID = demoId(2);
export const demoChapterId = (num: number) => demoId(1000 + num);

// Первая глава — с оформлением витрины (пометки на полях, правки), остальные — как в учебной книге.
const DEMO_TEXTS = [SAMPLE_PROSE, ...SAMPLE_CHAPTERS.slice(1).map((c) => c.content)];

export const DEMO_BOOK: Book = {
  id: DEMO_BOOK_ID,
  user_id: DEMO_USER_ID,
  imported_words: 0, is_sample: false,
  title: NOVEL.title,
  author: NOVEL.author,
  genre: NOVEL.genre,
  genres: [NOVEL.genre],
  cover: null,
  daily_goal: 500,
  goal: 90000,
  words: DEMO_TEXTS.reduce((sum, text) => sum + countWords(text), 0),
  share_token: null,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  created_at: '2026-05-01T00:00:00Z',
  updated_at: DEMO_TS,
};

export const demoChapter = (id: string, patch: Pick<ChapterMeta, 'title' | 'position'> & Partial<ChapterMeta>): ChapterMeta => ({
  id,
  book_id: DEMO_BOOK_ID,
  user_id: DEMO_USER_ID,
  synopsis: '',
  words: 0,
  status: 'draft',
  created_at: DEMO_TS,
  updated_at: DEMO_TS,
  ...patch,
});

export const DEMO_CHAPTERS: ChapterMeta[] = NOVEL.chapters.map((c, i) => demoChapter(demoChapterId(c.num), {
  title: c.title,
  position: i,
  synopsis: SAMPLE_CHAPTERS[i].synopsis,
  words: countWords(DEMO_TEXTS[i]),
  status: c.status,
}));

export const DEMO_CONTENT: Record<string, string> = Object.fromEntries(
  NOVEL.chapters.map((c, i) => [demoChapterId(c.num), DEMO_TEXTS[i]]),
);

const DEMO_LOCATION_POINTS: readonly (readonly [number, number])[] = [
  [0.44, 0.2], [0.57, 0.34], [0.43, 0.48], [0.56, 0.62], [0.44, 0.76],
];

const SAMPLE_CONNECTIONS: ReadonlyArray<{
  from: string;
  to: string;
  style: LocationConnection['style'];
  label: string;
}> = [
  { from: 'Терея', to: 'Сольва', style: 'road', label: 'Тракт' },
  { from: 'Сольва', to: 'Серая Цапля', style: 'road', label: 'Северный тракт' },
  { from: 'Серая Цапля', to: 'Корна', style: 'path', label: 'Снежный путь' },
  { from: 'Сольва', to: 'Лес Тихой', style: 'river', label: 'Река Тихая' },
];

export function demoCharacters(bookId: string, userId: string): Character[] {
  return SAMPLE_CHARACTERS.map((c) => ({
    ...c,
    id: demoId(2000 + c.position),
    book_id: bookId,
    user_id: userId,
    aliases: [],
    avatar_url: null,
    interior_life: '',
    exterior_life: '',
    gap: '',
    notes: '',
    created_at: DEMO_TS,
    updated_at: DEMO_TS,
  }));
}

export function demoRelationships(
  bookId: string,
  userId: string,
  characters: Character[],
): CharacterRelationship[] {
  const byName = new Map(characters.map((c) => [c.name, c.id]));
  return SAMPLE_RELATIONSHIPS.map((rel, idx) => {
    const a = byName.get(rel.from)!;
    const b = byName.get(rel.to)!;
    const swap = a > b;
    return {
      id: demoId(4000 + idx),
      book_id: bookId,
      user_id: userId,
      char_a_id: swap ? b : a,
      char_b_id: swap ? a : b,
      ...relationLabels(rel, swap),
      created_at: DEMO_TS,
      updated_at: DEMO_TS,
    };
  });
}

/** История отношений по главам. Порядок строк — как у demoRelationships. */
export function demoRelationshipEvents(relationships: CharacterRelationship[], characters: Character[]): RelationshipEvent[] {
  const nameOf = new Map(characters.map((c) => [c.id, c.name]));
  return SAMPLE_RELATIONSHIPS.flatMap((sample, idx) => {
    const rel = relationships[idx];
    const swap = nameOf.get(rel.char_a_id) !== sample.from;
    return sample.history.map((change) => ({
      id: demoId(6000 + idx * 100 + change.chapter),
      book_id: rel.book_id,
      user_id: rel.user_id,
      relationship_id: rel.id,
      chapter_id: demoChapterId(change.chapter),
      chapter_title: NOVEL.chapters[change.chapter - 1].title,
      ...relationLabels(change, swap),
      note: change.note,
      created_at: DEMO_TS,
      updated_at: DEMO_TS,
    }));
  });
}

export function demoLocations(bookId: string, userId: string): Location[] {
  return NOVEL.locations.map((loc, i) => {
    const [x, y] = DEMO_LOCATION_POINTS[i % DEMO_LOCATION_POINTS.length];
    return {
      id: demoId(3000 + i),
      book_id: bookId,
      user_id: userId,
      name: loc.name,
      type: loc.type,
      role: '',
      description: loc.note,
      x,
      y,
      size: 1,
      position: i,
      created_at: DEMO_TS,
      updated_at: DEMO_TS,
    };
  });
}

export function demoConnections(
  bookId: string,
  userId: string,
  locations: Location[],
): LocationConnection[] {
  const byName = new Map(locations.map((l) => [l.name, l.id]));
  return SAMPLE_CONNECTIONS.flatMap((c, i) => {
    const fromId = byName.get(c.from);
    const toId = byName.get(c.to);
    if (!fromId || !toId) return [];
    return [{
      id: demoId(5000 + i),
      book_id: bookId,
      user_id: userId,
      from_id: fromId,
      to_id: toId,
      style: c.style,
      label: c.label,
      created_at: DEMO_TS,
    }];
  });
}

export function demoMembers(characters: Character[], html: string): ChapterMemberRow[] {
  const mentioned = new Set(findMentionedCharacters(htmlToText(html), characters));
  return characters
    .filter((c) => mentioned.has(c.id))
    .map((c) => ({
      character_id: c.id,
      is_pov: c.name === SAMPLE_POV_NAME,
      auto_detected: true,
      manually_added: false,
      characters: c,
    }));
}

const OWNED = { book_id: DEMO_BOOK_ID, user_id: DEMO_USER_ID, created_at: DEMO_TS, updated_at: DEMO_TS };

export const demoNote = (id: string, patch: Pick<Note, 'kind' | 'text' | 'chapter_id' | 'custom_label' | 'position'>): Note =>
  ({ ...OWNED, id, custom_color: null, ...patch });

export const DEMO_NOTES: Note[] = SAMPLE_NOTES.map((n, i) => demoNote(demoId(7000 + i), {
  kind: n.kind, text: n.text, chapter_id: demoChapterId(n.chapter), custom_label: n.label ?? null, position: i,
}));

export const DEMO_ARTICLES: Article[] = SAMPLE_ARTICLES.map((a, i) => ({
  ...OWNED,
  id: demoId(9000 + i),
  title: a.title, aliases: [...a.aliases], category: a.category, body: a.body, match_lowercase: true,
}));

export const DEMO_CHARACTERS = demoCharacters(DEMO_BOOK_ID, DEMO_USER_ID);
export const DEMO_RELATIONSHIPS = demoRelationships(DEMO_BOOK_ID, DEMO_USER_ID, DEMO_CHARACTERS);
export const DEMO_RELATIONSHIP_EVENTS = demoRelationshipEvents(DEMO_RELATIONSHIPS, DEMO_CHARACTERS);
export const DEMO_LOCATIONS = demoLocations(DEMO_BOOK_ID, DEMO_USER_ID);

export const DEMO_TIMELINE: TimelineEvent[] = SAMPLE_TIMELINE.map((e, i) => ({
  ...OWNED,
  id: demoId(8000 + i),
  era: e.era, title: e.title, type: e.type, description: e.description, position: i,
  chapter_id: e.chapter ? demoChapterId(e.chapter) : null,
  character_ids: DEMO_CHARACTERS.filter((c) => e.people?.includes(c.name)).map((c) => c.id),
  location_id: DEMO_LOCATIONS.find((l) => l.name === e.place)?.id ?? null,
}));
export const DEMO_CONNECTIONS = demoConnections(DEMO_BOOK_ID, DEMO_USER_ID, DEMO_LOCATIONS);

/** Порядок, названия, статусы и синопсисы — как в начале. Главы посетителя остаются в конце. */
export function restoredChapters(chapters: ChapterMeta[]): ChapterMeta[] {
  const own = chapters.filter((c) => !DEMO_CHAPTERS.some((d) => d.id === c.id));
  return [...DEMO_CHAPTERS.map((d) => ({ ...d, words: chapters.find((c) => c.id === d.id)?.words ?? d.words })), ...own]
    .map((c, position) => ({ ...c, position }));
}

export function sameOutline(a: ChapterMeta[], b: ChapterMeta[]): boolean {
  return a.length === b.length && a.every((c, i) =>
    c.id === b[i].id && c.title === b[i].title && c.status === b[i].status && c.synopsis === b[i].synopsis);
}
