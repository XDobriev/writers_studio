import { describe, it, expect } from 'vitest';
import { chapterRelationPairs } from './chapterRelations';
import type { CharacterRelationship, RelationshipChapter, RelationshipEvent } from './relationships';

const rel = (over: Partial<CharacterRelationship>): CharacterRelationship => ({
  id: 'r1', book_id: 'b', user_id: 'u', char_a_id: 'anna', char_b_id: 'boris',
  label_a: 'любит', label_b: 'не замечает', is_secret: false, created_at: '', updated_at: '', ...over,
} as CharacterRelationship);
const chapters: RelationshipChapter[] = [
  { id: 'c1', title: 'Один', position: 0, created_at: '2026-01-01' },
  { id: 'c2', title: 'Два', position: 1, created_at: '2026-01-02' },
];
const event = (over: Partial<RelationshipEvent>): RelationshipEvent => ({
  id: 'e1', relationship_id: 'r1', chapter_id: 'c2', label_a: 'ненавидит', label_b: 'боится',
  is_secret: true, note: null, ...over,
} as RelationshipEvent);

describe('chapterRelationPairs', () => {
  it('берёт только связи между участниками главы', () => {
    const rels = [rel({}), rel({ id: 'r2', char_b_id: 'viktor' })];
    expect(chapterRelationPairs(['anna', 'boris'], rels, [], chapters, 'c1').map((p) => p.id)).toEqual(['r1']);
  });

  it('показывает состояние к концу этой главы, а не конец книги', () => {
    const events = [event({})];
    const inC1 = chapterRelationPairs(['anna', 'boris'], [rel({})], events, chapters, 'c1')[0];
    const inC2 = chapterRelationPairs(['anna', 'boris'], [rel({})], events, chapters, 'c2')[0];
    expect(inC1).toMatchObject({ labelFirst: 'любит', isSecret: false });
    expect(inC2).toMatchObject({ labelFirst: 'ненавидит', labelSecond: 'боится', isSecret: true });
  });

  it('подписи идут в порядке участников главы', () => {
    const p = chapterRelationPairs(['boris', 'anna'], [rel({})], [], chapters, 'c1')[0];
    expect(p).toMatchObject({ firstId: 'boris', secondId: 'anna', labelFirst: 'не замечает', labelSecond: 'любит' });
  });

  it('без участников и связей — пусто', () => {
    expect(chapterRelationPairs([], [rel({})], [], chapters, 'c1')).toEqual([]);
    expect(chapterRelationPairs(['anna', 'boris'], [], [], chapters, 'c1')).toEqual([]);
  });
});
