// Роли героя отдельно от characters.ts: публичным страницам не нужен репозиторий с Supabase.
export type CharacterRole = 'protagonist' | 'secondary' | 'minor';

export const ROLE_LABELS: Record<CharacterRole, string> = {
  protagonist: 'Главный герой',
  secondary: 'Второстепенный',
  minor: 'Эпизодический',
};
