import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SHEET } from './characterSheet';

const { books, createForm, createCharacter, counts } = vi.hoisted(() => ({
  books: new Map<string, { id: string; title: string }>(), createForm: vi.fn(), createCharacter: vi.fn(), counts: vi.fn(),
}));
vi.mock('./supabase', () => ({ supabase: {} }));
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

import { saveHeroToBook } from './heroToBook';

const draft = {
  sheet: { ...EMPTY_SHEET, name: ' Марта ', age: '25', role: 'secondary' as const, gap: 'Шутит о побеге. ' },
  full: false, heroId: 'hero-1', bookId: 'book-new', saveRequested: true,
};

beforeEach(() => {
  books.clear();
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

  it('сбой проверки книги не создаёт новую наугад', async () => {
    vi.spyOn(books, 'get').mockImplementationOnce(() => { throw new Error('Failed to fetch'); });
    await expect(saveHeroToBook({ userId: 'u', draft, target: { title: 'Маяк', cover: '' } })).rejects.toThrow('Failed to fetch');
    expect(createForm).not.toHaveBeenCalled();
  });
});
