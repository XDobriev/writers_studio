/**
 * Герои демо: вместо базы их отдаёт контекст, чтобы подсветка в тексте, карточка
 * и правая панель видели одних и тех же. Вне провайдера хуки работают как обычно.
 */
import { createContext } from 'react';
import type { Character } from './characters';
import type { ChapterMemberRow } from './crossrefs';
import type { CharacterRelationship } from './relationships';
import type { Location } from './locations';
import type { LocationConnection } from './connections';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { SAMPLE_POV_NAME, SAMPLE_RELATIONSHIPS } from '../data/sampleChapters';
import { NOVEL } from '../data/sample';

export interface DemoCast {
  characters: Character[];
  relationships: CharacterRelationship[];
  locations: Location[];
  membersOf: (chapterId: string) => ChapterMemberRow[];
  /** Переходит в открытый раздел демо (персонажи/карта) или открывает окно «Раздел доступен в студии». */
  openSection: (path?: string) => void;
}

export const DemoCastContext = createContext<DemoCast | null>(null);

const DEMO_TS = '2026-05-08T14:32:00Z';

const DEMO_LOCATION_POINTS: readonly (readonly [number, number])[] = [
  [0.44, 0.2], [0.57, 0.34], [0.43, 0.48], [0.56, 0.62], [0.44, 0.76],
];

const DEMO_CONNECTIONS: ReadonlyArray<{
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
    id: `00000000-0000-0000-0000-${String(2000 + c.position).padStart(12, '0')}`,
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
  return SAMPLE_RELATIONSHIPS.map(({ from, to, fromSees, toSees }, idx) => {
    const a = byName.get(from)!;
    const b = byName.get(to)!;
    const swap = a > b;
    return {
      id: `00000000-0000-0000-0000-${String(4000 + idx).padStart(12, '0')}`,
      book_id: bookId,
      user_id: userId,
      char_a_id: swap ? b : a,
      char_b_id: swap ? a : b,
      label_a: swap ? toSees : fromSees,
      label_b: swap ? fromSees : toSees,
      is_secret: idx === 2,
      created_at: DEMO_TS,
      updated_at: DEMO_TS,
    };
  });
}

export function demoLocations(bookId: string, userId: string): Location[] {
  return NOVEL.locations.map((loc, i) => {
    const [x, y] = DEMO_LOCATION_POINTS[i % DEMO_LOCATION_POINTS.length];
    return {
      id: `00000000-0000-0000-0000-${String(3000 + i).padStart(12, '0')}`,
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
  return DEMO_CONNECTIONS.flatMap((c, i) => {
    const fromId = byName.get(c.from);
    const toId = byName.get(c.to);
    if (!fromId || !toId) return [];
    return [{
      id: `00000000-0000-0000-0000-${String(5000 + i).padStart(12, '0')}`,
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
