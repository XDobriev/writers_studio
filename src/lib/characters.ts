import { supabase, storagePathFromPublicUrl } from './supabase';
import { createRepository, DbError, isAlreadyCreated } from './repository';
import { optimizeImage, AVATAR_OPTS } from './imageOptimize';
import { removeOutboxItem } from './offlineStore';
import type { Tables } from './database.types';
import { offlineCharacters } from './offlineEntities';
import { updateKeepingForeignText } from './foreignText';
import type { SeenText } from './longText';
import { normalizeName } from './nameForms';
import type { CharacterRole } from './characterRoles';

export { displayQuote } from './displayQuote';
export { ROLE_LABELS, type CharacterRole } from './characterRoles';

// Выведено из БД (Tables<'characters'>); role сужен до union для ROLE_LABELS/exhaustive-проверок.
export type Character = Omit<Tables<'characters'>, 'role'> & { role: CharacterRole };

export type CharacterPatch = Partial<
  Pick<Character, 'name' | 'role' | 'age' | 'quote' | 'appearance' | 'personality' | 'interior_life' | 'exterior_life' | 'gap' | 'backstory' | 'notes' | 'position' | 'avatar_url' | 'aliases'>
>;

const repo = createRepository<Character>(
  'characters',
  { name: 'Без имени', role: 'protagonist', position: 0 },
  [{ column: 'position', ascending: true }, { column: 'created_at', ascending: true }],
);

/** Все персонажи книги одним запросом — для экспорта (глоссарий «Действующие лица»). */
export function listAllCharacters(bookId: string): Promise<Character[]> {
  return repo.list(bookId);
}

export async function listCharactersPage(bookId: string, from: number, to: number): Promise<Character[]> {
  const { data, error } = await supabase
    .from('characters')
    .select('*')
    .eq('book_id', bookId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true })
    .range(from, to);
  if (error) throw new DbError(error.message, error.code, 'characters');
  return (data ?? []) as Character[];
}

/**
 * Шаг «добавить персонажа» в онбординге: важен факт, а не список — отсюда limit(1).
 * Персонажи демо-книги не в счёт.
 */
export async function hasAnyCharacter(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('characters')
    .select('id, books!inner(is_sample)')
    .eq('user_id', userId)
    .eq('books.is_sample', false)
    .limit(1);
  if (error) throw new DbError(error.message, error.code, 'characters');
  return (data ?? []).length > 0;
}

const BLANK_TEXT_FIELDS = ['name', 'quote', 'appearance', 'personality', 'interior_life', 'exterior_life', 'gap', 'backstory', 'notes'] as const;

/** Персонаж, которого только что создали и ни разу не тронули: ни текста, ни возраста, ни аватара, роль по умолчанию. */
export function isBlankCharacter(c: Character): boolean {
  return (
    BLANK_TEXT_FIELDS.every((f) => c[f].trim() === '') &&
    c.age === null &&
    !c.avatar_url &&
    c.aliases.length === 0 &&
    c.role === 'protagonist'
  );
}

export async function createCharacter(
  bookId: string,
  userId: string,
  patch: ({ id?: string } & CharacterPatch) = {},
): Promise<Character> {
  try {
    return await repo.create(bookId, userId, patch);
  } catch (err) {
    // Идемпотентный повтор после офлайн-создания (запись уже создана с этим client UUID).
    if (patch.id && await isAlreadyCreated('characters', patch.id, err)) {
      const { id, ...rest } = patch;
      if (Object.keys(rest).length > 0) return updateCharacter(id, rest);
      const { data, error } = await supabase
        .from('characters')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw new DbError(error.message, error.code, 'characters');
      return data as Character;
    }
    throw err;
  }
}

export function updateCharacter(id: string, patch: CharacterPatch, seen?: SeenText): Promise<Character> {
  return updateKeepingForeignText(repo, 'characters', id, patch, seen);
}

export async function deleteCharacter(id: string): Promise<void> {
  await repo.delete(id);
  void removeOutboxItem(offlineCharacters.key(id));
}

export async function uploadCharacterAvatar(characterId: string, file: File): Promise<string> {
  // Папка — того, кто загружает: Storage пускает писать только в свою, а персонажа мог создать
  // другой участник книги. getSession заодно прикрепляет токен к Storage (см. ensureAuthReady).
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Войдите заново, чтобы загрузить портрет.');
  const optimized = await optimizeImage(file, AVATAR_OPTS);
  const ext = optimized.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${session.user.id}/${characterId}.${ext}`;
  const { error } = await supabase.storage
    .from('character-avatars')
    .upload(path, optimized, { upsert: true, contentType: optimized.type });
  if (error) throw error;
  const { data } = supabase.storage.from('character-avatars').getPublicUrl(path);
  // Путь не меняется между загрузками (upsert) — ?t= сбрасывает кэш браузера/CDN.
  return `${data.publicUrl}?t=${Date.now()}`;
}

/**
 * Путь файла в бакете, если он принадлежит именно этому персонажу (`<user>/<characterId>.<ext>`).
 * После переноса в продолжение серии аватар копии ссылается на файл оригинала:
 * удалять чужой файл нельзя — у книги-источника пропала бы картинка.
 */
function ownAvatarPath(characterId: string, avatarUrl: string): string | null {
  const path = storagePathFromPublicUrl(avatarUrl, 'character-avatars');
  if (!path) return null;
  const file = path.split('/')[1] ?? '';
  return file.startsWith(`${characterId}.`) ? path : null;
}

// Для активного редактора storage.remove намеренно отклоняется RLS — удалять файлы
// из Storage может только владелец книги.
export async function deleteCharacterAvatar(characterId: string, avatarUrl: string): Promise<void> {
  // Сначала запись, потом файл: при сбое записи у героя осталась бы ссылка на стёртую картинку.
  await updateCharacter(characterId, { avatar_url: null });
  const path = ownAvatarPath(characterId, avatarUrl);
  // Ждём: новый портрет ляжет по тому же пути, запоздалое удаление стёрло бы его.
  if (path) await supabase.storage.from('character-avatars').remove([path]).catch(() => {});
}

/** Отбор героев для поиска: по имени или другому имени; «Петр» находит «Пётр». */
export function filterCharacters(characters: Character[], role: CharacterRole | 'all', query: string): Character[] {
  const q = normalizeName(query.trim());
  return characters.filter((c) =>
    (role === 'all' || c.role === role)
    && (!q || normalizeName(c.name).includes(q) || !!c.aliases?.some((a) => normalizeName(a).includes(q))));
}

/** Поиск по всей книге, а не только по загруженным страницам списка. */
export async function searchCharactersServer(
  bookId: string,
  query: string,
  role: CharacterRole | 'all',
): Promise<Character[]> {
  // Отбор здесь, а не в запросе: часть элемента массива aliases PostgREST искать не умеет.
  return filterCharacters(await listAllCharacters(bookId), role, query);
}

export function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '··';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const ROLE_COLOR: Record<CharacterRole, string> = {
  protagonist: 'var(--accent)',
  secondary: 'var(--info)',
  minor: 'var(--ink-4)',
};

export const ROLE_PORTRAIT_BG: Record<CharacterRole, string> = {
  protagonist: 'linear-gradient(160deg, oklch(0.30 0.020 30), oklch(0.22 0.010 30))',
  secondary: 'linear-gradient(160deg, oklch(0.34 0.035 60), oklch(0.22 0.02 55))',
  minor: 'linear-gradient(160deg, oklch(0.30 0.03 80), oklch(0.20 0.02 80))',
};
