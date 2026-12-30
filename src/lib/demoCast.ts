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
import type { Note, NoteKind } from './notes';
import type { TimelineEvent } from './timeline';
import type { Article } from './encyclopedia';

/** Заметки демо живут в памяти страницы: добавить, исправить и удалить можно, в базу ничего не уходит. */
export interface DemoNoteActions {
  add: (note: { kind: NoteKind; text: string; label?: string; chapterId?: string }) => Note;
  update: (id: string, patch: { kind: NoteKind; text: string; label?: string }) => Note | undefined;
  remove: (id: string) => void;
}

export interface DemoCast {
  characters: Character[];
  relationships: CharacterRelationship[];
  relationshipEvents: RelationshipEvent[];
  chapters: ChapterMeta[];
  locations: Location[];
  notes: Note[];
  noteActions: DemoNoteActions;
  timelineEvents: TimelineEvent[];
  articles: Article[];
  membersOf: (chapterId: string) => ChapterMemberRow[];
  /** Текст главы вместе с тем, что посетитель успел в неё вписать. */
  textOf: (chapterId: string) => string;
  /** Посетитель открыл досье героя рядом с текстом. */
  onCharacterOpen: () => void;
  /** Переходит в открытый раздел демо или открывает окно о закрытом. Путь — как в настоящей книге. */
  openSection: (path?: string) => void;
}

export const DemoCastContext = createContext<DemoCast | null>(null);
