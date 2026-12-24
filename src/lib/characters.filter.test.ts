import { expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, storagePathFromPublicUrl: () => null }));

import { filterCharacters, type Character } from './characters';

const characters = [
  { id: 'p', name: 'Пётр Семёнов', aliases: ['Тёма'], role: 'secondary' },
  { id: 'a', name: 'Алиса', aliases: null, role: 'protagonist' },
] as unknown as Character[];

it.each(['Пётр', 'петр ', 'СЕМЕНОВ', 'тема'])('поиск «%s» находит Петра: «ё» и «е» равны', (query) => {
  expect(filterCharacters(characters, 'all', query).map((c) => c.id)).toEqual(['p']);
});

it('пустой запрос не отбирает, роль учитывается вместе с запросом', () => {
  expect(filterCharacters(characters, 'all', '  ')).toHaveLength(2);
  expect(filterCharacters(characters, 'protagonist', 'петр')).toEqual([]);
});
