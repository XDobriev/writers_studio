import {
  resolveRelationship,
  type CharacterRelationship, type RelationshipChapter, type RelationshipEvent,
} from './relationships';

/** Связь двух героев главы в состоянии «к концу этой главы». */
export type ChapterRelationPair = {
  id: string;
  /** Герой, из чьей карточки открывается граф: первый по порядку участников. */
  firstId: string;
  secondId: string;
  labelFirst: string;
  labelSecond: string;
  isSecret: boolean;
};

/**
 * Какие связи показать рядом с текстом главы: только между её участниками.
 * Состояние берётся тем же `resolveRelationship`, что у графа и списка, поэтому цифры совпадают.
 * Порядок — по порядку участников, чтобы список не прыгал при перерисовке.
 */
export function chapterRelationPairs(
  memberIds: string[],
  relationships: CharacterRelationship[],
  events: RelationshipEvent[],
  chapters: RelationshipChapter[],
  chapterId: string,
): ChapterRelationPair[] {
  const order = new Map(memberIds.map((id, i) => [id, i]));
  const pairs: ChapterRelationPair[] = [];
  for (const rel of relationships) {
    const a = order.get(rel.char_a_id);
    const b = order.get(rel.char_b_id);
    if (a === undefined || b === undefined) continue;
    const state = resolveRelationship(rel, events, chapters, chapterId);
    // Подписи хранятся в каноническом порядке (a < b); показываем в порядке участников главы.
    const straight = a <= b;
    pairs.push({
      id: rel.id,
      firstId: straight ? rel.char_a_id : rel.char_b_id,
      secondId: straight ? rel.char_b_id : rel.char_a_id,
      labelFirst: (straight ? state.label_a : state.label_b) ?? '',
      labelSecond: (straight ? state.label_b : state.label_a) ?? '',
      isSecret: state.is_secret,
    });
  }
  return pairs.sort((x, y) =>
    (order.get(x.firstId)! - order.get(y.firstId)!) || (order.get(x.secondId)! - order.get(y.secondId)!));
}
