import { supabase, type Book } from './supabase';
import { createBook, createBookWithSeriesTransfer, deleteBook } from './books';
import { countWords, createChaptersBulk } from './chapters';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';
import type { SeriesTransferState } from '../components/SeriesTransferPicker';
import { COVERS } from '../components/CoverPicker';
import { NOVEL } from '../data/sample';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { SAMPLE_CHAPTERS, SAMPLE_POV_NAME } from '../data/sampleChapters';
import { SAMPLE_ARTICLES, SAMPLE_NOTES, SAMPLE_TIMELINE } from '../data/sampleWorld';
import { relationLabels, SAMPLE_RELATIONSHIPS } from '../data/sampleRelations';

export type LiteraryFormId = 'novel' | 'novella' | 'short_story' | 'free';

export interface LiteraryForm {
  id: LiteraryFormId;
  title: string;
  subtitle: string;
  description: string;
  targetWords: number | null;
}

export const LITERARY_FORMS: readonly LiteraryForm[] = [
  {
    id: 'novel',
    title: 'Роман',
    subtitle: 'Стандарт большой прозы',
    description: 'Стартует с первой главы. Главы нумеруются по ходу повествования.',
    targetWords: 70000,
  },
  {
    id: 'novella',
    title: 'Повесть',
    subtitle: 'Компактная история',
    description: 'Компактная история с единым сюжетным фокусом без лишних делений.',
    targetWords: 30000,
  },
  {
    id: 'short_story',
    title: 'Рассказ',
    subtitle: 'Малая форма',
    description: 'Единая сцена или короткий сюжет на один вечер чтения.',
    targetWords: 5000,
  },
  {
    id: 'free',
    title: 'Свободный объём',
    subtitle: 'Чистый лист',
    description: 'Никаких рамок, подсказок и предписаний — пишите полностью свободно.',
    targetWords: null,
  },
];

export interface CreateBookFromFormOptions {
  /** Id от клиента, см. BookCreateInput. */
  id?: string;
  title: string;
  formId: string;
  targetWords?: number | null;
  genres?: string[];
  cover?: string;
  seriesTransfer?: SeriesTransferState;
}

export async function createBookFromLiteraryForm(
  userId: string,
  options: CreateBookFromFormOptions,
): Promise<Book> {
  const title = options.title.trim();
  const targetWords = options.targetWords ?? null;
  const genres = options.genres;
  const cover = options.cover;

  let book: Book;

  if (options.seriesTransfer?.enabled) {
    book = await createBookWithSeriesTransfer(
      {
        title,
        user_id: userId,
        genres,
        target_words: targetWords,
        cover,
      },
      options.seriesTransfer,
    );
  } else {
    book = await createBook({
      ...(options.id ? { id: options.id } : {}),
      title,
      user_id: userId,
      genres,
      target_words: targetWords,
      cover,
    });
  }

  try {
    await createChaptersBulk(book.id, userId, [
      {
        title: 'Глава 1',
        position: 0,
        content: '',
        words: 0,
      },
    ]);
  } catch (err) {
    await deleteBook(book.id).catch(() => undefined);
    throw err;
  }

  return book;
}

/** То же название в /demo и примерах на сайте. Копии, созданные до 27.12.2026, называются «Город, которого нет». */
export const SAMPLE_BOOK_TITLE = NOVEL.title;
export const SAMPLE_BOOK_AUTHOR = 'Анна Корвин';
export const SAMPLE_BOOK_TAG = 'Демо-книга';

/**
 * Точки демо-локаций на карте, в долях холста. Держатся в средней полосе: на телефоне
 * карта открывается серединой (см. начальное вписывание в WorldMap).
 * Те же значения — в миграции 20261207181000 для уже заведённых демо-книг.
 */
const SAMPLE_LOCATION_POINTS: readonly (readonly [number, number])[] = [
  [0.44, 0.2], [0.57, 0.34], [0.43, 0.48], [0.56, 0.62], [0.44, 0.76],
];

/**
 * Демо-роман («Северный архив»), не расходующий бесплатный лимит книг.
 * Только признак из БД: по нему же считает триггер лимита, иначе интерфейс
 * пообещает слот, в котором сервер откажет.
 */
export function isSampleBook(book: Book | null | undefined): boolean {
  return book?.is_sample === true;
}

/**
 * Клонирует роман «Северный архив» в аккаунт автора без расхода
 * бесплатного лимита (books.is_sample).
 * При сбое любого шага созданная книга гарантированно откатывается.
 */
export async function cloneSampleBook(userId: string): Promise<Book> {
  const chaptersToCreate = NOVEL.chapters.map((c, i) => ({
    title: c.title,
    status: c.status,
    ...SAMPLE_CHAPTERS[i],
    words: countWords(SAMPLE_CHAPTERS[i].content),
    position: i,
  }));
  const totalWords = chaptersToCreate.reduce((sum, c) => sum + c.words, 0);

  // 1. Создание книги с признаком демо и тегом жанра
  const book = await createBook({
    user_id: userId,
    title: SAMPLE_BOOK_TITLE,
    author: SAMPLE_BOOK_AUTHOR,
    genre: NOVEL.genre,
    genres: [NOVEL.genre, SAMPLE_BOOK_TAG],
    goal: 90000,
    words: totalWords,
    imported_words: totalWords,
    cover: COVERS[1] ?? COVERS[0],
    is_sample: true,
  });

  try {
    // 2. 10 глав: у первых шести есть текст, остальные — план
    const chapters = await createChaptersBulk(book.id, userId, chaptersToCreate);

    // 3. Персонажи (3 ключевых персонажа — соблюдаем Free limit <= 3)
    const charactersToCreate = SAMPLE_CHARACTERS.map((c) => ({
      ...c,
      book_id: book.id,
      user_id: userId,
      id: crypto.randomUUID(),
    }));
    const { error: charErr } = await supabase.from('characters').insert(charactersToCreate);
    if (charErr) throw charErr;
    const characterId = new Map(charactersToCreate.map((c) => [c.name, c.id]));

    // Персонажи в главах — тем же поиском по тексту, что и в редакторе.
    const matchable = charactersToCreate.map(({ id, name }) => ({ id, name, aliases: [] }));
    const links = chapters.flatMap((chapter) =>
      findMentionedCharacters(htmlToText(SAMPLE_CHAPTERS[chapter.position].content), matchable).map((id) => ({
        book_id: book.id,
        user_id: userId,
        chapter_id: chapter.id,
        character_id: id,
        is_pov: id === characterId.get(SAMPLE_POV_NAME),
        auto_detected: true,
      })));
    const { error: linkErr } = await supabase.from('chapter_characters').insert(links);
    if (linkErr) throw linkErr;

    const chapterByNumber = new Map(chapters.map((c) => [c.position + 1, c.id]));
    const relations = SAMPLE_RELATIONSHIPS.map((sample) => {
      const a = characterId.get(sample.from)!;
      const b = characterId.get(sample.to)!;
      const swap = a > b;
      const row = {
        id: crypto.randomUUID(),
        book_id: book.id,
        user_id: userId,
        char_a_id: swap ? b : a,
        char_b_id: swap ? a : b,
        ...relationLabels(sample, swap),
      };
      const events = sample.history.map((change) => ({
        book_id: book.id,
        user_id: userId,
        relationship_id: row.id,
        chapter_id: chapterByNumber.get(change.chapter)!,
        ...relationLabels(change, swap),
        note: change.note,
      }));
      return { row, events };
    });
    const { error: relErr } = await supabase.from('character_relationships').insert(relations.map((r) => r.row));
    if (relErr) throw relErr;
    const { error: historyErr } = await supabase.from('character_relationship_events').insert(relations.flatMap((r) => r.events));
    if (historyErr) throw historyErr;

    const notes = SAMPLE_NOTES.map((note, position) => ({
      book_id: book.id,
      user_id: userId,
      chapter_id: chapterByNumber.get(note.chapter)!,
      kind: note.kind,
      custom_label: note.label ?? null,
      text: note.text,
      position,
    }));
    const { error: noteErr } = await supabase.from('notes').insert(notes);
    if (noteErr) throw noteErr;

    // 4. Локации
    const locationsToCreate = NOVEL.locations.map((loc, i) => {
      const [x, y] = SAMPLE_LOCATION_POINTS[i % SAMPLE_LOCATION_POINTS.length];
      return {
        id: crypto.randomUUID(),
        book_id: book.id,
        user_id: userId,
        name: loc.name,
        type: loc.type,
        description: loc.note,
        position: i,
        x,
        y,
      };
    });
    const { error: locErr } = await supabase.from('locations').insert(locationsToCreate);
    if (locErr) throw locErr;

    // 5. События хронологии: на Free остаётся место для своих (sampleWorld.test.ts)
    const timelineToCreate = SAMPLE_TIMELINE.map((t, i) => ({
      book_id: book.id,
      user_id: userId,
      era: t.era,
      title: t.title,
      type: t.type,
      description: t.description,
      chapter_id: t.chapter ? chapterByNumber.get(t.chapter)! : null,
      character_ids: (t.people ?? []).map((name) => characterId.get(name)!),
      location_id: locationsToCreate.find((l) => l.name === t.place)?.id ?? null,
      position: i,
    }));
    const { error: timeErr } = await supabase.from('timeline_events').insert(timelineToCreate);
    if (timeErr) throw timeErr;

    const { error: articleErr } = await supabase.from('encyclopedia_articles').insert(SAMPLE_ARTICLES.map((a) => ({
      book_id: book.id,
      user_id: userId,
      title: a.title,
      aliases: [...a.aliases],
      category: a.category,
      body: a.body,
      match_lowercase: true,
    })));
    if (articleErr) throw articleErr;

    return book;
  } catch (err) {
    await deleteBook(book.id).catch(() => undefined);
    throw err;
  }
}

