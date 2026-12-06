/**
 * Единая логика сопоставления токена с именем/псевдонимом персонажа.
 * Используется в useCharacterHover (one word vs alias) и в crossrefs (full text search).
 *
 * Стратегия:
 * - Нормализация: lowercase + ё→е
 * - Для коротких псевдонимов (< 5 символов): точное совпадение
 * - Для длинных (≥ 5 символов): совпадение по стему (первые len-2 символа, но не короче 4) + до 4 доп. символов
 *   Это покрывает основные падежные окончания русских имён. Минимум 4 символа в стеме исключает
 *   ложные срабатывания («Мария» ≠ «март»). Та же логика в SQL: chapter_character_alias_pattern.
 */

const MIN_STEM = 4;

function stemLength(normalized: string): number {
  return Math.max(normalized.length - 2, MIN_STEM);
}

function normalizeAlias(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

/**
 * Проверяет, соответствует ли один токен (слово) псевдониму персонажа.
 * Используется в hover-карточке для слова под курсором.
 */
export function matchesAlias(token: string, alias: string): boolean {
  const trimmed = alias.trim();
  if (trimmed.length < 2) return false;
  const normAlias = normalizeAlias(trimmed);
  const normToken = normalizeAlias(token);
  if (normToken === normAlias) return true;
  if (normAlias.length >= 5) {
    const stem = normAlias.slice(0, stemLength(normAlias));
    return normToken.startsWith(stem) && normToken.length - stem.length <= 4;
  }
  return false;
}

/**
 * Строит RegExp для поиска псевдонима в произвольном тексте.
 * Учитывает Unicode-границы слов (кириллица не поддерживается \b).
 * Для длинных псевдонимов матчит по стему + падежные окончания (как matchesAlias).
 * Используется в crossrefs для сканирования текста глав.
 * Возвращает null для слишком коротких/пустых псевдонимов.
 */
export function makeAliasPattern(alias: string): RegExp | null {
  const trimmed = alias.trim();
  if (trimmed.length < 2) return null;
  const normalized = normalizeAlias(trimmed);
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundary = '(?<![\\p{L}\\p{N}_])';
  const end = '(?![\\p{L}\\p{N}_])';
  // Псевдоним нормализован (ё→е), а текст главы — нет: «е» в паттерне матчит обе буквы.
  const yo = (s: string) => s.replace(/е/g, '[её]');
  try {
    if (normalized.length >= 5) {
      // Экранирование не сдвигает границу стема: спецсимволы считаем по исходной строке.
      const stem = normalized.slice(0, stemLength(normalized)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`${boundary}${yo(stem)}[\\p{L}]{0,4}${end}`, 'iu');
    }
    return new RegExp(`${boundary}${yo(escaped)}${end}`, 'iu');
  } catch {
    return null;
  }
}
