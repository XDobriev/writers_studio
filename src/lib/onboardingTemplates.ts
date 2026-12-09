import { supabase, type Book } from './supabase';
import { createBook, createBookWithSeriesTransfer, deleteBook } from './books';
import { countWords, createChaptersBulk } from './chapters';
import { findMentionedCharacters } from './characterMatching';
import { htmlToText } from './htmlUtils';
import type { SeriesTransferState } from '../components/SeriesTransferPicker';
import { COVERS } from '../components/CoverPicker';
import { NOVEL } from '../data/sample';
import { SAMPLE_CHAPTERS, SAMPLE_NOTE_CHAPTERS, SAMPLE_POV_NAME, SAMPLE_RELATIONSHIPS } from '../data/sampleChapters';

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

export const SAMPLE_BOOK_TITLE = 'Город, которого нет';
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
 * Демо-роман («Город, которого нет»), не расходующий бесплатный лимит книг.
 * Только признак из БД: по нему же считает триггер лимита, иначе интерфейс
 * пообещает слот, в котором сервер откажет.
 */
export function isSampleBook(book: Book | null | undefined): boolean {
  return book?.is_sample === true;
}

/**
 * Клонирует роман «Город, которого нет» в аккаунт автора без расхода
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
    const charactersToCreate = [
      {
        book_id: book.id,
        user_id: userId,
        name: 'Иней Ворон',
        role: 'protagonist' as const,
        age: 31,
        quote: '«Город, которого нет», — мысленно повторила она, и эти слова легли в её память как мокрое железо в снег.',
        backstory: 'Картограф ордена Тереи. Получила приказ восстановить карту исчезнувшего города Корны.',
        appearance: 'Худая, в тёмном шерстяном плаще картографа с серебряной пряжкой.',
        personality: 'Сдержанная, наблюдательная, склонна к методичной работе с деталями.',
        position: 0,
      },
      {
        book_id: book.id,
        user_id: userId,
        name: 'Стен Кальм',
        role: 'secondary' as const,
        age: 64,
        quote: 'Карты лгут чаще, чем люди, потому что людям верят меньше.',
        backstory: 'Хранитель архива Тереи. Знает всё о старых экспедициях.',
        appearance: 'Седой, сухощавый, пальцы испачканы железо-галловыми чернилами.',
        personality: 'Ворчливый, осторожный, преданный архиву.',
        position: 1,
      },
      {
        book_id: book.id,
        user_id: userId,
        name: 'Лето Маркис',
        role: 'secondary' as const,
        age: 38,
        quote: 'Тракт не любит тех, кто смотрит назад.',
        backstory: 'Наёмник, встреченный в трактире «Серая Цапля». Бывал в Корне до катастрофы.',
        appearance: 'Шрам через левую бровь, потрёпанная кольчуга, спокойный тяжёлый взгляд.',
        personality: 'Прагматичный, молчаливый, надёжный в бою.',
        position: 2,
      },
    ].map((c) => ({ ...c, id: crypto.randomUUID() }));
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

    const relationships = SAMPLE_RELATIONSHIPS.map(({ from, to, fromSees, toSees }) => {
      const a = characterId.get(from)!;
      const b = characterId.get(to)!;
      // В базе пара хранится с char_a_id < char_b_id, подписи переезжают вместе с id.
      const swap = a > b;
      return {
        book_id: book.id,
        user_id: userId,
        char_a_id: swap ? b : a,
        char_b_id: swap ? a : b,
        label_a: swap ? toSees : fromSees,
        label_b: swap ? fromSees : toSees,
      };
    });
    const { error: relErr } = await supabase.from('character_relationships').insert(relationships);
    if (relErr) throw relErr;

    const notes = NOVEL.margins.map((note, position) => ({
      book_id: book.id,
      user_id: userId,
      chapter_id: chapters.find((c) => c.position === SAMPLE_NOTE_CHAPTERS[note.id] - 1)!.id,
      kind: note.kind,
      text: note.text,
      position,
    }));
    const { error: noteErr } = await supabase.from('notes').insert(notes);
    if (noteErr) throw noteErr;

    // 4. Локации
    const locationsToCreate = NOVEL.locations.map((loc, i) => {
      const [x, y] = SAMPLE_LOCATION_POINTS[i % SAMPLE_LOCATION_POINTS.length];
      return {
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

    // 5. События хронологии (7 событий — соблюдаем Free limit <= 10)
    const timelineToCreate = NOVEL.timeline.map((t, i) => ({
      book_id: book.id,
      user_id: userId,
      era: t.era,
      title: t.title,
      type: t.type,
      description: '',
      position: i,
    }));
    const { error: timeErr } = await supabase.from('timeline_events').insert(timelineToCreate);
    if (timeErr) throw timeErr;

    return book;
  } catch (err) {
    await deleteBook(book.id).catch(() => undefined);
    throw err;
  }
}

