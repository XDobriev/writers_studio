import { useMemo } from 'react';
import { filterCharacters, type Character, type CharacterRole } from './characters';

export type RoleFilter = 'all' | CharacterRole;

export function useCharacterFilter(
  characters: Character[] | undefined,
  roleFilter: RoleFilter,
  query: string,
): Character[] {
  return useMemo(
    () => (characters ? filterCharacters(characters, roleFilter, query) : []),
    [characters, roleFilter, query],
  );
}
