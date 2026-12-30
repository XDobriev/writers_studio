/**
 * Данные демо: вместо базы их отдаёт контекст, чтобы текст, карточки, панель справа и разделы
 * видели одну и ту же учебную книгу. Вне провайдера хуки работают как обычно.
 * Сами данные — в demoBook.ts: этот файл нужен всему приложению и не должен тянуть их за собой.
 */
import { createContext } from 'react';
import type { ChapterMeta } from './chapters';
import type { Character } from './characters';
import type { ChapterMemberRow } from './crossrefs';
import type { CharacterRelationship, RelationshipEvent } from './relationships';
import type { Location } from './locations';

export interface DemoCast {
  characters: Character[];
  relationships: CharacterRelationship[];
  relationshipEvents: RelationshipEvent[];
  chapters: ChapterMeta[];
  locations: Location[];
  membersOf: (chapterId: string) => ChapterMemberRow[];
  /** Текст главы вместе с тем, что посетитель успел в неё вписать. */
  textOf: (chapterId: string) => string;
  /** Переходит в открытый раздел демо или открывает окно о закрытом. Путь — как в настоящей книге. */
  openSection: (path?: string) => void;
}

export const DemoCastContext = createContext<DemoCast | null>(null);
