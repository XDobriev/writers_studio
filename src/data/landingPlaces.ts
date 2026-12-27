// Карта на лендинге: места учебной книги, главы, где они упоминаются, и герои этих глав.
// Главы и герои сверены с текстами книги теми же правилами поиска, что и в студии (landingPlaces.test.ts).
import { NOVEL } from './sample';

export interface LandingPlace {
  name: string;
  /** Значок типа места, как на карте студии (TYPE_GLYPHS). */
  glyph: string;
  /** Положение метки в процентах поля карты. */
  x: number;
  y: number;
  chapters: readonly number[];
}

export const LANDING_PLACES: readonly LandingPlace[] = [
  { name: 'Терея', glyph: '◆', x: 14, y: 68, chapters: [1] },
  { name: 'Сольва', glyph: '●', x: 37, y: 34, chapters: [1, 3, 5] },
  { name: 'Серая Цапля', glyph: '▲', x: 60, y: 62, chapters: [3] },
  { name: 'Корна', glyph: '◆', x: 84, y: 22, chapters: [1, 2, 3, 5, 6] },
];

/** Герои по главам, именами из текста. */
export const LANDING_CAST: Record<number, string> = {
  1: 'Иней', 2: 'Иней, Стен', 3: 'Иней, Лето', 4: 'Иней, Лето', 5: 'Иней, Стен, Лето', 6: 'Иней, Лето',
};

export const placeNote = (name: string) => NOVEL.locations.find((l) => l.name === name)!.note;
export const chapterTitle = (num: number) => NOVEL.chapters[num - 1].title;
