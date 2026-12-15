/**
 * Герои демо: вместо базы их отдаёт контекст, чтобы подсветка в тексте, карточка
 * и правая панель видели одних и тех же. Вне провайдера хуки работают как обычно.
 */
import { createContext } from 'react';
import type { Character } from './characters';
import type { ChapterMemberRow } from './crossrefs';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { SAMPLE_POV_NAME } from '../data/sampleChapters';

export interface DemoCast {
  characters: Character[];
  membersOf: (chapterId: string) => ChapterMemberRow[];
  /** Открывает окно «Раздел доступен в студии». */
  openSection: () => void;
}

export const DemoCastContext = createContext<DemoCast | null>(null);

const DEMO_TS = '2026-05-08T14:32:00Z';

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
