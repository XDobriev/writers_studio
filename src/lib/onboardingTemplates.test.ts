// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  LITERARY_FORMS,
  createBookFromLiteraryForm,
  cloneSampleBook,
  isSampleBook,
  SAMPLE_BOOK_TITLE,
  SAMPLE_BOOK_AUTHOR,
  SAMPLE_BOOK_TAG,
} from './onboardingTemplates';
import type { Book } from './supabase';
import { SAMPLE_ARTICLES, SAMPLE_TIMELINE } from '../data/sampleWorld';

const { inserted } = vi.hoisted(() => ({ inserted: {} as Record<string, unknown> }));

vi.mock('./supabase', () => ({
  supabase: {
    from: vi.fn((table: string) => ({
      insert: vi.fn((rows: unknown) => {
        inserted[table] = rows;
        return Promise.resolve({ data: null, error: null });
      }),
    })),
  },
}));

vi.mock('./books', () => ({
  createBook: vi.fn(),
  createBookWithSeriesTransfer: vi.fn(),
  deleteBook: vi.fn(),
}));

vi.mock('./chapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./chapters')>()),
  createChaptersBulk: vi.fn(async (_bookId: string, _userId: string, items: { position?: number }[]) =>
    items.map((it) => ({ id: `chapter-${it.position}`, position: it.position }))),
}));

import { createBook, createBookWithSeriesTransfer, deleteBook } from './books';
import { createChaptersBulk, countWords, type ChapterBulkItem } from './chapters';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';

describe('onboardingTemplates: LITERARY_FORMS', () => {
  it('содержит 4 литературные формы с корректными целями слов', () => {
    expect(LITERARY_FORMS).toHaveLength(4);
    const ids = LITERARY_FORMS.map((f) => f.id);
    expect(ids).toEqual(['novel', 'novella', 'short_story', 'free']);

    const novel = LITERARY_FORMS.find((f) => f.id === 'novel');
    expect(novel?.targetWords).toBe(70000);
    expect(novel?.title).toBe('Роман');
    expect(novel?.subtitle).toBe('Стандарт большой прозы');
    expect(novel?.description).toBeTruthy();

    const novella = LITERARY_FORMS.find((f) => f.id === 'novella');
    expect(novella?.targetWords).toBe(30000);
    expect(novella?.title).toBe('Повесть');
    expect(novella?.subtitle).toBe('Компактная история');

    const shortStory = LITERARY_FORMS.find((f) => f.id === 'short_story');
    expect(shortStory?.targetWords).toBe(5000);
    expect(shortStory?.title).toBe('Рассказ');
    expect(shortStory?.subtitle).toBe('Малая форма');

    const free = LITERARY_FORMS.find((f) => f.id === 'free');
    expect(free?.targetWords).toBeNull();
    expect(free?.title).toBe('Свободный объём');
    expect(free?.subtitle).toBe('Чистый лист');
  });
});

describe('createBookFromLiteraryForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('создает роман с переданными жанрами, обложкой и целью', async () => {
    const mockBook = { id: 'book-novel-1', title: 'Остров бурь', user_id: 'u-1', target_words: 70000 };
    vi.mocked(createBook).mockResolvedValueOnce(mockBook as any);
    vi.mocked(createChaptersBulk).mockResolvedValueOnce([{ id: 'c-1', book_id: 'book-novel-1', title: 'Глава 1' }] as any);

    const result = await createBookFromLiteraryForm('u-1', {
      title: 'Остров бурь',
      formId: 'novel',
      targetWords: 70000,
      genres: ['Фэнтези', 'Остросюжетный боевик с элементами фантастики'],
      cover: '#7c1d1d',
    });

    expect(createBook).toHaveBeenCalledWith({
      title: 'Остров бурь',
      user_id: 'u-1',
      genres: ['Фэнтези', 'Остросюжетный боевик с элементами фантастики'],
      target_words: 70000,
      cover: '#7c1d1d',
    });
    expect(createChaptersBulk).toHaveBeenCalledWith('book-novel-1', 'u-1', [
      { title: 'Глава 1', position: 0, content: '', words: 0 },
    ]);
    expect(result).toBe(mockBook);
  });

  it('откатывает книгу через deleteBook при ошибке вставки первой главы', async () => {
    const mockBook = { id: 'book-fail-1', title: 'Сбойная книга', user_id: 'u-1' };
    vi.mocked(createBook).mockResolvedValueOnce(mockBook as any);
    vi.mocked(createChaptersBulk).mockRejectedValueOnce(new Error('DB chapter insert error'));
    vi.mocked(deleteBook).mockResolvedValueOnce(undefined);

    await expect(
      createBookFromLiteraryForm('u-1', {
        title: 'Сбойная книга',
        formId: 'novel',
      }),
    ).rejects.toThrow('DB chapter insert error');

    expect(deleteBook).toHaveBeenCalledWith('book-fail-1');
  });

  it('использует createBookWithSeriesTransfer, если передана серия', async () => {
    const mockBook = { id: 'book-series-2', title: 'Том 2' };
    vi.mocked(createBookWithSeriesTransfer).mockResolvedValueOnce(mockBook as any);

    const transfer = {
      enabled: true,
      sourceBookId: 'book-1',
      characters: true,
      locationsMap: true,
      notes: true,
      timeline: false,
      encyclopedia: true,
    };

    await createBookFromLiteraryForm('u-1', {
      title: 'Том 2',
      formId: 'novel',
      targetWords: 70000,
      genres: ['Фэнтези'],
      cover: '#1c3a4a',
      seriesTransfer: transfer,
    });

    expect(createBookWithSeriesTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Том 2', target_words: 70000 }),
      transfer,
    );
  });
});

describe('isSampleBook', () => {
  it('возвращает false для null/undefined', () => {
    expect(isSampleBook(null)).toBe(false);
    expect(isSampleBook(undefined)).toBe(false);
  });

  it('верит только признаку is_sample из БД — по нему же считается лимит', () => {
    expect(isSampleBook({ is_sample: true } as unknown as Book)).toBe(true);
  });

  it('жанр, название и автор сами по себе демо не делают', () => {
    const book = { is_sample: false, title: SAMPLE_BOOK_TITLE, author: SAMPLE_BOOK_AUTHOR, genres: [SAMPLE_BOOK_TAG] } as unknown as Book;
    expect(isSampleBook(book)).toBe(false);
  });
});

describe('cloneSampleBook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('клонирует «Северный архив» с главами, персонажами и событиями', async () => {
    const mockBook = {
      id: 'mock-book-id',
      title: SAMPLE_BOOK_TITLE,
      author: SAMPLE_BOOK_AUTHOR,
    };
    vi.mocked(createBook).mockResolvedValueOnce(mockBook as any);

    const book = await cloneSampleBook('user-1');
    expect(book.title).toBe('Северный архив');
    expect(createBook).toHaveBeenCalledWith(
      expect.objectContaining({
        title: SAMPLE_BOOK_TITLE,
        author: SAMPLE_BOOK_AUTHOR,
        genres: expect.arrayContaining([SAMPLE_BOOK_TAG]),
        is_sample: true,
      }),
    );
    expect(createChaptersBulk).toHaveBeenCalled();
    const { supabase } = await import('./supabase');
    expect(supabase.from).toHaveBeenCalledWith('characters');
    expect(supabase.from).toHaveBeenCalledWith('locations');
    expect(supabase.from).toHaveBeenCalledWith('timeline_events');
  });

  it('локации демо-книги видны сразу и на телефоне: доли в средней полосе карты', async () => {
    vi.mocked(createBook).mockResolvedValueOnce({ id: 'mock-book-id' } as any);

    await cloneSampleBook('user-1');

    const locations = inserted.locations as { x: number; y: number }[];
    expect(locations.length).toBeGreaterThan(0);
    for (const { x, y } of locations) {
      // Портретный экран открывает карту серединой по высоте: на 390 px видно примерно x 0.36–0.64.
      expect(x).toBeGreaterThanOrEqual(0.4);
      expect(x).toBeLessThanOrEqual(0.6);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(1);
    }
    expect(new Set(locations.map((l) => `${l.x}:${l.y}`)).size).toBe(locations.length);
  });

  it('откатывает созданную книгу при сбое добавления глав или персонажей', async () => {
    const mockBook = {
      id: 'mock-book-id',
      title: SAMPLE_BOOK_TITLE,
      author: SAMPLE_BOOK_AUTHOR,
    };
    vi.mocked(createBook).mockResolvedValueOnce(mockBook as any);
    vi.mocked(createChaptersBulk).mockRejectedValueOnce(new Error('Network error on chapters'));
    vi.mocked(deleteBook).mockResolvedValueOnce(undefined);

    await expect(cloneSampleBook('user-1')).rejects.toThrow('Network error on chapters');
    expect(deleteBook).toHaveBeenCalledWith('mock-book-id');
  });

  async function cloned() {
    vi.mocked(createBook).mockResolvedValueOnce({ id: 'mock-book-id' } as any);
    await cloneSampleBook('user-1');
    return {
      book: vi.mocked(createBook).mock.calls[0][0],
      chapters: vi.mocked(createChaptersBulk).mock.calls[0][2] as ChapterBulkItem[],
      characters: inserted.characters as { id: string; name: string; aliases?: string[] }[],
      links: inserted.chapter_characters as { chapter_id: string; character_id: string; is_pov: boolean; auto_detected: boolean }[],
      history: inserted.character_relationship_events as { relationship_id: string; chapter_id: string; label_a: string; label_b: string; note: string; is_secret: boolean }[],
      relationships: inserted.character_relationships as { id: string; char_a_id: string; char_b_id: string; label_a: string; label_b: string }[],
      notes: inserted.notes as { chapter_id: string; text: string; kind: string }[],
    };
  }

  it('счётчик каждой главы равен числу слов в её тексте, а счётчик книги — их сумме', async () => {
    const { book, chapters } = await cloned();

    for (const chapter of chapters) expect(chapter.words).toBe(countWords(chapter.content ?? ''));
    const total = chapters.reduce((sum, c) => sum + (c.words ?? 0), 0);
    expect(book.words).toBe(total);
    // Иначе текст примера засчитался бы автору как написанный им.
    expect(book.imported_words).toBe(total);
  });

  it('в первых шести главах настоящий текст, остальные — пустой план с синопсисом', async () => {
    const { chapters } = await cloned();

    expect(chapters).toHaveLength(10);
    for (const chapter of chapters.slice(0, 6)) expect(chapter.words).toBeGreaterThan(100);
    for (const chapter of chapters.slice(6)) expect(chapter.content).toBe('');
    for (const chapter of chapters) expect(chapter.synopsis).toBeTruthy();
  });

  it('в тексте нет разметки витрины: в редакторе она выглядела бы зачёркиванием', async () => {
    const { chapters } = await cloned();

    const all = chapters.map((c) => c.content).join('');
    expect(all).not.toMatch(/<(del|ins|span)\b/);
  });

  it('статусы глав как в примере: готовые, в работе и план', async () => {
    const { chapters } = await cloned();

    expect(chapters.map((c) => c.status)).toEqual(
      ['done', 'done', 'done', 'progress', 'progress', 'progress', 'draft', 'draft', 'draft', 'draft'],
    );
  });

  it('первая глава начинается с текста: название главы редактор показывает сам', async () => {
    const { chapters } = await cloned();

    expect(chapters[0].content).not.toContain('<h2');
    expect(chapters[0].content).not.toContain('Глава первая');
    expect(chapters[0].content?.trimStart().startsWith('<p class="no-indent">Корна исчезла')).toBe(true);
  });

  it('персонажи связаны друг с другом, пара записана в каноническом порядке', async () => {
    const { characters, relationships } = await cloned();

    const ids = new Set(characters.map((c) => c.id));
    expect(relationships).toHaveLength(2);
    for (const r of relationships) {
      expect(ids.has(r.char_a_id) && ids.has(r.char_b_id)).toBe(true);
      expect(r.char_a_id < r.char_b_id).toBe(true);
      expect(r.label_a).toBeTruthy();
      expect(r.label_b).toBeTruthy();
    }
  });

  it('подписи связи не меняются местами из-за случайного порядка id', async () => {
    const { characters, relationships } = await cloned();

    const id = (name: string) => characters.find((c) => c.name === name)!.id;
    const [ineya, sten] = [id('Иней Ворон'), id('Стен Кальм')];
    const pair = relationships.find((r) => [r.char_a_id, r.char_b_id].sort().join() === [ineya, sten].sort().join())!;
    expect(pair.char_a_id === ineya ? pair.label_a : pair.label_b).toBe('Наставник');
    expect(pair.char_a_id === sten ? pair.label_a : pair.label_b).toBe('Ученица');
  });

  it('история отношений Иней и Лето — та же, что в демо и на лендинге', async () => {
    const { characters, relationships, history } = await cloned();

    const id = (name: string) => characters.find((c) => c.name === name)!.id;
    const [ineya, leto] = [id('Иней Ворон'), id('Лето Маркис')];
    const pair = relationships.find((r) => [r.char_a_id, r.char_b_id].sort().join() === [ineya, leto].sort().join())!;
    const straight = pair.char_a_id === ineya;
    expect(history.filter((e) => e.relationship_id === pair.id).map((e) => [
      e.chapter_id, straight ? e.label_a : e.label_b, straight ? e.label_b : e.label_a, e.is_secret,
    ])).toEqual([
      ['chapter-2', 'Проводник', 'Заказчица', false],
      ['chapter-4', 'Спутник', 'Попутчица', true],
      ['chapter-5', 'Единственный свидетель', 'Попутчица', false],
    ]);
    for (const e of history) expect(e.note).toBeTruthy();
  });

  it('персонажи привязаны к тем главам, где названы по имени; повествование — от лица Иней', async () => {
    const { characters, chapters, links } = await cloned();

    const matchable = characters.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases ?? [] }));
    const ineya = characters.find((c) => c.name === 'Иней Ворон')!.id;
    for (const chapter of chapters.slice(0, 6)) {
      const own = links.filter((l) => l.chapter_id === `chapter-${chapter.position}`);
      const mentioned = findMentionedCharacters(htmlToText(chapter.content ?? ''), matchable);
      expect(own.map((l) => l.character_id).sort()).toEqual([...mentioned].sort());
      expect(own.filter((l) => l.is_pov).map((l) => l.character_id)).toEqual([ineya]);
    }
    expect(new Set(links.map((l) => l.character_id)).size).toBe(3);
  });

  it('в демо есть заметки на полях, привязанные к главам', async () => {
    const { notes } = await cloned();

    expect(notes.length).toBeGreaterThanOrEqual(4);
    for (const note of notes) {
      expect(note.text).toBeTruthy();
      expect(note.chapter_id).toMatch(/^chapter-\d$/);
    }
  });

  it('хронология с привязкой к главам и статьи энциклопедии — те же, что в демо', async () => {
    await cloned();
    const events = inserted.timeline_events as { title: string; chapter_id: string | null }[];
    expect(events.map((e) => e.title)).toEqual(SAMPLE_TIMELINE.map((e) => e.title));
    expect(events.filter((e) => e.chapter_id).length).toBeGreaterThan(0);
    const articles = inserted.encyclopedia_articles as { title: string }[];
    expect(articles.map((a) => a.title)).toEqual(SAMPLE_ARTICLES.map((a) => a.title));
  });
});
