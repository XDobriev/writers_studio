// Восстановление книги из полного архива: всегда новая книга. Описание: docs/features/book-archive.md.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ARCHIVE_DATA_FILE, ARCHIVE_TABLES, archiveFields, fitToPlan, imageSources, isArchiveImage, NOT_ARCHIVE, ORDERED_TABLES,
  parseArchive, replaceImages, withNewIds, type ArchiveRow, type ArchiveTable, type BookArchive,
} from './bookArchive';
import { createBook, mapBackgroundPath, updateBook } from './books';
import { sniffImageMime } from './export';
import { AVATAR_OPTS, COVER_OPTS, MAP_BG_OPTS, optimizeImage, type OptimizeOpts } from './imageOptimize';
import { imageExtension } from './importImages';
import type { PlanLimits } from './profiles';
import { DbError } from './repository';
import { sanitizeChapterHtml } from './sanitizeChapter';
import { ensureAuthReady, supabase, type Book } from './supabase';
import { cleanUnfinishedRestores, runRestore, workingTitle } from './unfinishedRestore';
import { newClientUuid } from './uuid';

// Имя таблицы здесь динамическое, как в repository.ts.
const db = supabase as unknown as SupabaseClient;

/** Архив читается в память целиком: больше вкладка на телефоне не выдержит. */
const MAX_ARCHIVE_BYTES = 500 * 1024 * 1024;
const BATCH_BYTES = 3 * 1024 * 1024;
const BATCH_ROWS = 500;
const UPLOADS = 4;
/** Потолок бакетов: 5 МБ, JPEG, PNG и WebP. Остальное сначала сжимается. */
const BUCKET_BYTES = 5 * 1024 * 1024;
const BUCKET_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const CHAPTER_IMAGE_OPTS: OptimizeOpts = { maxSize: 1600, quality: 0.85 };

export interface OpenedArchive extends BookArchive {
  readImage: (path: string) => Promise<ArrayBuffer | null>;
}

export async function openArchive(file: File): Promise<OpenedArchive> {
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error('Архив больше 500 МБ: браузер не сможет его открыть. Напишите нам, поможем восстановить книгу.');
  const { default: JSZip } = await import('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('Файл не открывается как ZIP. Возможно, он скачался не полностью: попробуйте скачать архив ещё раз.');
  }
  const data = zip.file(ARCHIVE_DATA_FILE);
  if (!data) throw new Error(NOT_ARCHIVE);
  return {
    ...parseArchive(await data.async('string')),
    readImage: async (path) => (await zip.file(path)?.async('arraybuffer')) ?? null,
  };
}

/** Картинка уходит как есть: повторное сжатие портило бы её с каждым восстановлением. */
async function uploadImage(bucket: string, path: (ext: string) => string, data: ArrayBuffer, opts: OptimizeOpts): Promise<string> {
  const mime = sniffImageMime(data);
  if (!mime) throw new Error('Не картинка');
  let file = new File([data], 'image', { type: mime });
  if (!BUCKET_MIMES.includes(mime) || data.byteLength > BUCKET_BYTES) file = await optimizeImage(file, opts);
  const target = path(imageExtension(file.type) ?? 'webp');
  const storage = supabase.storage.from(bucket);
  const send = () => storage.upload(target, file, { upsert: true, contentType: file.type });
  let { error } = await send();
  if (error) ({ error } = await send());
  if (error) throw error;
  return storage.getPublicUrl(target).data.publicUrl;
}

async function insertRows(table: ArchiveTable, rows: ArchiveRow[]): Promise<void> {
  const send = async (batch: ArchiveRow[]) => {
    const { error } = await db.from(table).insert(batch);
    if (error) throw new DbError(error.message, error.code, table);
  };
  let batch: ArchiveRow[] = [];
  let size = 0;
  for (const row of rows) {
    const bytes = new Blob([JSON.stringify(row)]).size;
    if (batch.length && (size + bytes > BATCH_BYTES || batch.length >= BATCH_ROWS)) {
      await send(batch);
      batch = [];
      size = 0;
    }
    batch.push(row);
    size += bytes;
  }
  if (batch.length) await send(batch);
}

/**
 * Записи истории, чья глава удалена. База принимает новую запись только с главой, поэтому запись
 * встаёт на первую главу и сразу отвязывается: название удалённой главы при этом сохраняется.
 */
async function insertDetachedEvents(rows: ArchiveRow[], chapterId: string | undefined): Promise<void> {
  // Без глав привязать не к чему: окно предупреждает об этом до начала.
  if (!chapterId) return;
  for (const row of rows) {
    await insertRows('character_relationship_events', [{ ...row, chapter_id: chapterId }]);
    const { error } = await db.from('character_relationship_events')
      .update({ chapter_id: null, chapter_title: row.chapter_title }).eq('id', row.id);
    if (error) throw new DbError(error.message, error.code, 'character_relationship_events');
  }
}

export interface RestoredBook {
  book: Book;
  /** Картинки, которых нет в архиве или которые не загрузились. */
  skippedImages: number;
}

/** Создаёт новую книгу. Недоделанную при сбое убирает `runRestore`, архив остаётся у автора. */
export async function restoreArchive({ archive, title, userId, limits }: {
  archive: OpenedArchive;
  title: string;
  userId: string;
  limits: PlanLimits;
}): Promise<RestoredBook> {
  const { book: source, rows: kept } = fitToPlan(archive, limits);
  const rows = withNewIds(kept, newClientUuid);
  await ensureAuthReady();
  // Иначе на Free место занимала бы книга прошлой попытки.
  await cleanUnfinishedRestores(userId);
  const id = newClientUuid();
  const draftTitle = workingTitle(title);
  const startedAt = Date.now();
  let skippedImages = 0;
  const restored = await runRestore({ id, userId, title: draftTitle }, async () => {
    const book = await createBook({
      id, user_id: userId, title: draftTitle, author: source.author, genre: source.genre, genres: source.genres, goal: source.goal,
      cover: isArchiveImage(source.cover) ? '' : source.cover,
    });
    const jobs: (() => Promise<void>)[] = [];
    /** Ссылка на новый файл, а если его нет — `null`. */
    const urls = new Map<string, string | null>();
    const plan = (key: string, path: unknown, bucket: string, target: (ext: string) => string, opts: OptimizeOpts) => {
      if (!isArchiveImage(path) || urls.has(key)) return;
      urls.set(key, null);
      jobs.push(async () => {
        try {
          const data = await archive.readImage(path);
          if (data) urls.set(key, await uploadImage(bucket, target, data, opts));
        } catch { /* посчитается ниже: книга без картинки лучше, чем без текста */ }
        if (!urls.get(key)) skippedImages++;
      });
    };
    // Ссылка в сеть остаётся ссылкой: картинка с чужого сайта в архив не попадает.
    const link = (key: string, value: unknown) => (isArchiveImage(value) ? urls.get(key) ?? null : value);
    plan('cover', source.cover, 'book-covers', (ext) => `${userId}/${newClientUuid()}.${ext}`, COVER_OPTS);
    plan('map', source.map_bg_url, 'map-backgrounds', () => mapBackgroundPath(userId, book.id), MAP_BG_OPTS);
    const texts = [...rows.chapters, ...rows.draft_scenes];
    for (const path of new Set(texts.flatMap((row) => imageSources(row.content as string)))) {
      plan(path, path, 'chapter-images', (ext) => `${userId}/${book.id}/${newClientUuid()}.${ext}`, CHAPTER_IMAGE_OPTS);
    }
    const worker = async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); };
    const upload = () => Promise.all(Array.from({ length: UPLOADS }, worker));
    await upload();
    // Сразу в книгу: если восстановление сорвётся, обложка уйдёт из хранилища вместе с ней.
    const cover = link('cover', source.cover) as string | null;
    if (cover && cover !== book.cover) await updateBook(book.id, { cover });

    const ready = (table: ArchiveTable, row: ArchiveRow, index: number): ArchiveRow => {
      const next: ArchiveRow = { ...row, book_id: book.id, user_id: userId };
      if (ORDERED_TABLES.has(table)) next.position = index;
      // Связи и значки показываются по времени создания: у строк одной пачки оно совпало бы.
      if (!next.created_at) next.created_at = new Date(startedAt + index).toISOString();
      for (const [name, field] of Object.entries(archiveFields(table))) {
        if (field.kind === 'html') {
          // Архив мог прийти от другого человека: в тексте остаётся только разметка редактора.
          next[name] = replaceImages(sanitizeChapterHtml(row[name] as string).replaceAll(' disabled=""', ''), (src) => link(src, src) as string | null);
        }
        // Портрет из архива ставится после записи героя, см. insertAvatars.
        if (field.kind === 'image' && isArchiveImage(row[name])) next[name] = null;
      }
      return next;
    };
    /** Хранилище принимает портрет, только когда герой уже записан. */
    const insertAvatars = async () => {
      for (const c of rows.characters) plan(c.id, c.avatar_url, 'character-avatars', (ext) => `${userId}/${c.id}.${ext}`, AVATAR_OPTS);
      await upload();
      for (const c of rows.characters) {
        const url = urls.get(c.id);
        if (!url) continue;
        const { error } = await db.from('characters').update({ avatar_url: url }).eq('id', c.id);
        if (error) throw new DbError(error.message, error.code, 'characters');
      }
    };
    for (const table of ARCHIVE_TABLES) {
      const list = rows[table].map((row, i) => ready(table, row, i));
      if (table !== 'character_relationship_events') {
        await insertRows(table, list);
        if (table === 'characters') await insertAvatars();
        continue;
      }
      await insertDetachedEvents(list.filter((e) => e.chapter_id === null), rows.chapters[0]?.id);
      await insertRows(table, list.filter((e) => e.chapter_id !== null));
    }

    const words = rows.chapters.reduce((sum, c) => sum + (c.words as number), 0);
    const mapUrl = link('map', source.map_bg_url) as string | null;
    const saved = await updateBook(book.id, {
      title,
      daily_goal: source.daily_goal,
      // Восстановленный текст — точка отсчёта статистики, а не «написано сегодня».
      imported_words: words,
      // Адрес фона не меняется при замене файла: `?t=` сбрасывает кэш.
      map_bg_url: isArchiveImage(source.map_bg_url) && mapUrl ? `${mapUrl}?t=${Date.now()}` : mapUrl,
      map_template: source.map_template,
    });
    return { ...saved, words };
  });
  return { book: restored, skippedImages };
}
