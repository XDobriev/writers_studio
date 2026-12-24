// Герой из анкеты /anketa-personazha становится карточкой в книге.
import { getBook, getBookContentCounts, updateBook } from './books';
import { cleanAge, type HeroSheet } from './characterSheet';
import { createCharacter, type Character, type CharacterPatch } from './characters';
import { isBookNotFound } from './errors';
import { createBookFromLiteraryForm } from './onboardingTemplates';
import type { HeroDraft } from './pendingHero';
import type { Book } from './supabase';

export type HeroTarget = { bookId: string } | { title: string; cover: string };

function heroPatch({ name, age, ...sheet }: HeroSheet): CharacterPatch {
  const years = cleanAge(age);
  const texts = Object.fromEntries(Object.entries(sheet).map(([key, value]) => [key, value.trim()]));
  return { ...texts, role: sheet.role, name: name.trim(), age: years ? Number(years) : null };
}

/** Прошлая попытка могла создать книгу и потерять ответ: тогда берём её, а не заводим вторую. */
async function newBook(userId: string, id: string, title: string, cover: string): Promise<Book> {
  try {
    const existing = await getBook(id);
    return existing.title === title ? existing : await updateBook(id, { title });
  } catch (e) {
    if (!isBookNotFound(e)) throw e;
  }
  return createBookFromLiteraryForm(userId, { id, title, formId: 'novel', targetWords: 70_000, genres: [], cover });
}

/** `book` — новая книга, которой ещё нет на полке. */
export async function saveHeroToBook({ userId, draft, target }: {
  userId: string;
  draft: HeroDraft;
  target: HeroTarget;
}): Promise<{ hero: Character; book: Book | null }> {
  const book = 'title' in target ? await newBook(userId, draft.bookId, target.title.trim(), target.cover) : null;
  const bookId = book ? book.id : (target as { bookId: string }).bookId;
  const position = book ? 0 : (await getBookContentCounts(bookId)).characters;
  const hero = await createCharacter(bookId, userId, { id: draft.heroId, ...heroPatch(draft.sheet), position });
  return { hero, book };
}
