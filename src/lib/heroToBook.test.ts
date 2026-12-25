import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SHEET } from './characterSheet';

const { books, createForm, createCharacter, counts, createChapter, rows } = vi.hoisted(() => ({
  createChapter: vi.fn(), rows: { chapters: 1, hero: null as { id: string } | null },
  books: new Map<string, { id: string; title: string }>(), createForm: vi.fn(), createCharacter: vi.fn(), counts: vi.fn(),
}));
vi.mock('./supabase', () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: rows.hero, error: null }),
    then: (done: (r: object) => void) => done({ count: rows.chapters, error: null }),
  };
  return { supabase: { from: () => query } };
});
vi.mock('./chapters', () => ({ createChapter }));
vi.mock('./books', () => ({
  getBook: async (id: string) => {
    const book = books.get(id);
    if (!book) throw Object.assign(new Error('Книга не найдена'), { code: 'NOT_FOUND' });
    return book;
  },
  updateBook: async (id: string, patch: object) => ({ ...books.get(id), ...patch }),
  getBookContentCounts: counts,
}));
vi.mock('./onboardingTemplates', () => ({ createBookFromLiteraryForm: createForm }));
vi.mock('./characters', () => ({ createCharacter }));

import { hasRoomForHero, saveHeroToBook } from './heroToBook';

const draft = {
  sheet: { ...EMPTY_SHEET, name: ' Марта ', age: '25', role: 'secondary' as const, gap: 'Шутит о побеге. ' },
  full: false, heroId: 'hero-1', bookId: 'book-new', saveRequested: true,
};

beforeEach(() => {
  books.clear();
  Object.assign(rows, { chapters: 1, hero: null });
  createChapter.mockReset();
  counts.mockReset().mockResolvedValue({ characters: 2 });
  createForm.mockReset().mockImplementation(async (_user: string, o: { id: string; title: string }) => {
    const book = { id: o.id, title: o.title };
    books.set(o.id, book);
    return book;
  });
  createCharacter.mockReset().mockImplementation(async (book_id: string, _user: string, patch: object) => ({ book_id, ...patch }));
});

describe('герой из анкеты в книгу', () => {
  it('в свою книгу: последним в списке, со всеми ответами, даже скрытыми краткой анкетой', async () => {
    const { hero, book } = await saveHeroToBook({ userId: 'u', draft, target: { bookId: 'mine' } });
    expect(book).toBeNull();
    expect(createForm).not.toHaveBeenCalled();
    expect(hero).toEqual({
      book_id: 'mine', id: 'hero-1', position: 2, name: 'Марта', age: 25, role: 'secondary', gap: 'Шутит о побеге.',
      appearance: '', personality: '', interior_life: '', exterior_life: '', backstory: '', quote: '',
    });
  });

  it('в новую книгу: книга с заданным id, возраст можно не указывать', async () => {
    const { hero, book } = await saveHeroToBook({
      userId: 'u', draft: { ...draft, sheet: { ...draft.sheet, age: '' } }, target: { title: ' Маяк ', cover: 'c' },
    });
    expect(createForm.mock.calls[0][1]).toMatchObject({ id: 'book-new', title: 'Маяк', cover: 'c' });
    expect(book?.id).toBe('book-new');
    expect(hero).toMatchObject({ book_id: 'book-new', age: null, position: 0 });
  });

  it('повтор после сбоя на герое берёт уже созданную книгу и тот же id героя', async () => {
    createCharacter.mockRejectedValueOnce(new Error('Failed to fetch'));
    const target = { title: 'Маяк', cover: 'c' };
    await expect(saveHeroToBook({ userId: 'u', draft, target })).rejects.toThrow();
    const { book } = await saveHeroToBook({ userId: 'u', draft, target: { ...target, title: 'Маяк на краю' } });
    expect(createForm).toHaveBeenCalledOnce();
    expect(book).toEqual({ id: 'book-new', title: 'Маяк на краю' });
    expect(createCharacter.mock.calls.map((c) => c[2].id)).toEqual(['hero-1', 'hero-1']);
  });

  it('книга без глав после потерянного ответа получает первую главу, книга с главой второй не получает', async () => {
    books.set('book-new', { id: 'book-new', title: 'Маяк' });
    const target = { title: 'Маяк', cover: 'c' };
    await saveHeroToBook({ userId: 'u', draft, target });
    expect(createChapter).not.toHaveBeenCalled();
    rows.chapters = 0;
    await saveHeroToBook({ userId: 'u', draft, target });
    expect(createChapter).toHaveBeenCalledExactlyOnceWith('book-new', 'u', { title: 'Глава 1', content: '' });
  });

  it('место в книге: уже созданный этой анкетой герой лимит не занимает', async () => {
    expect(await hasRoomForHero('mine', 'hero-1', 3)).toBe(true);
    counts.mockResolvedValue({ characters: 3 });
    expect(await hasRoomForHero('mine', 'hero-1', 3)).toBe(false);
    rows.hero = { id: 'hero-1' };
    expect(await hasRoomForHero('mine', 'hero-1', 3)).toBe(true);
  });

  it('сбой проверки книги не создаёт новую наугад', async () => {
    vi.spyOn(books, 'get').mockImplementationOnce(() => { throw new Error('Failed to fetch'); });
    await expect(saveHeroToBook({ userId: 'u', draft, target: { title: 'Маяк', cover: '' } })).rejects.toThrow('Failed to fetch');
    expect(createForm).not.toHaveBeenCalled();
  });
});
