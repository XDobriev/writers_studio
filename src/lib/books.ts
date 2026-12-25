import * as Sentry from './monitoring';
import { ensureAuthReady, storagePathFromPublicUrl, supabase, type Book } from './supabase';
import { optimizeImage, COVER_OPTS } from './imageOptimize';
import type { Tables } from './database.types';

export type BookPatch = Partial<
  Pick<Book, 'title' | 'author' | 'genre' | 'genres' | 'words' | 'goal' | 'daily_goal' | 'cover' | 'share_token' | 'map_bg_url' | 'map_template' | 'imported_words'>
>;

export interface BookCreateInput {
  /** Id от клиента: повтор после потерянного ответа не создаёт вторую книгу. */
  id?: string;
  user_id: string;
  title: string;
  genre?: string | null;
  genres?: string[];
  goal?: number;
  words?: number;
  /** Слова, с которыми книга появилась: в «написано» не идут. */
  imported_words?: number;
  cover?: string;
  author?: string | null;
  target_words?: number | null;
  /** Демо-роман: не занимает бесплатный слот. Ставится только при создании, дальше БД не даёт менять. */
  is_sample?: boolean;
}

export async function getBook(id: string): Promise<Book> {
  const { data, error } = await supabase.from('books').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) {
    const err = Object.assign(new Error('Книга не найдена'), { code: 'NOT_FOUND', status: 404 });
    throw err;
  }
  return data as Book;
}

export async function listBooks(): Promise<Book[]> {
  const { data, error } = await supabase
    .from('books')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Book[];
}

export async function createBook(input: BookCreateInput): Promise<Book> {
  const payload = {
    ...(input.id ? { id: input.id } : {}),
    user_id: input.user_id,
    title: input.title,
    genre: input.genre ?? null,
    genres: input.genres ?? [],
    goal: input.goal ?? (input.target_words ? Math.max(0, input.target_words) : 0),
    words: input.words ?? 0,
    ...(input.imported_words ? { imported_words: input.imported_words } : {}),
    cover: input.cover ?? '',
    author: input.author ?? null,
    ...(input.is_sample ? { is_sample: true } : {}),
  };
  const { data, error } = await supabase.from('books').insert(payload).select().single();
  if (error) throw error;
  return data as Book;
}

export type Series = Tables<'series'>;

/** Что переносить из книги-источника в книгу-продолжение. */
export interface SeriesTransferOptions {
  characters: boolean;
  locationsMap: boolean;
  notes: boolean;
  timeline: boolean;
  encyclopedia: boolean;
}

export interface BookContentCounts {
  characters: number;
  locations: number;
  notes: number;
  timeline: number;
  encyclopedia: number;
}

export async function listSeries(): Promise<Series[]> {
  const { data, error } = await supabase.from('series').select('*');
  if (error) throw error;
  return data ?? [];
}

/**
 * Серия создаётся в RPC с названием книги-источника — но название серии и название
 * первого романа совпадают редко. Без этого правка недоступна ниоткуда.
 */
export async function updateSeries(id: string, title: string): Promise<Series> {
  const { data, error } = await supabase
    .from('series')
    .update({ title })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

type CountableTable = 'characters' | 'locations' | 'notes' | 'timeline_events' | 'encyclopedia_articles';

async function countRows(table: CountableTable, bookId: string): Promise<number> {
  const { count, error } = await supabase
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq('book_id', bookId);
  if (error) throw error;
  return count ?? 0;
}

/** Счётчики для чекбоксов переноса. Только чтение — Promise.all безопасен. */
export async function getBookContentCounts(bookId: string): Promise<BookContentCounts> {
  const [characters, locations, notes, timeline, encyclopedia] = await Promise.all([
    countRows('characters', bookId),
    countRows('locations', bookId),
    countRows('notes', bookId),
    countRows('timeline_events', bookId),
    countRows('encyclopedia_articles', bookId),
  ]);
  return { characters, locations, notes, timeline, encyclopedia };
}

/**
 * Копирует выбранное содержимое книги-источника в книгу-продолжение и связывает
 * обе книги в серию. Атомарно на стороне БД (RPC), с remap ID связей.
 * Книги остаются независимыми: правка/удаление в одной не влияет на другую.
 */
export async function duplicateBookContent(
  sourceBookId: string,
  targetBookId: string,
  userId: string,
  opts: SeriesTransferOptions,
): Promise<void> {
  const { error } = await supabase.rpc('duplicate_book_content', {
    p_source: sourceBookId,
    p_target: targetBookId,
    p_characters: opts.characters,
    p_locations_map: opts.locationsMap,
    p_notes: opts.notes,
    p_timeline: opts.timeline,
    p_encyclopedia: opts.encyclopedia,
  });
  if (error) throw error;
  if (opts.locationsMap) await copyMapBackground(targetBookId, userId);
  if (opts.characters) await copyCharacterAvatars(targetBookId, userId);
}

export async function createBookWithSeriesTransfer(
  input: BookCreateInput,
  seriesTransfer: {
    enabled?: boolean;
    sourceBookId?: string;
    characters?: boolean;
    locationsMap?: boolean;
    notes?: boolean;
    timeline?: boolean;
    encyclopedia?: boolean;
  },
): Promise<Book> {
  const book = await createBook(input);
  if (seriesTransfer.enabled && seriesTransfer.sourceBookId) {
    try {
      await duplicateBookContent(
        seriesTransfer.sourceBookId,
        book.id,
        input.user_id,
        {
          characters: !!seriesTransfer.characters,
          locationsMap: !!seriesTransfer.locationsMap,
          notes: !!seriesTransfer.notes,
          timeline: !!seriesTransfer.timeline,
          encyclopedia: !!seriesTransfer.encyclopedia,
        },
      );
    } catch (err) {
      await deleteBook(book.id).catch(() => undefined);
      throw err;
    }
  }
  return book;
}

const AVATAR_BUCKET = 'character-avatars';

// Копии персонажей ссылаются на файлы аватаров оригиналов: удаление аватара в книге-источнике
// удаляло бы картинку и у копии, новая загрузка — меняла бы её. Копируем файлы под id копий
// и одним RPC перешиваем ссылки (upsert нельзя — BEFORE INSERT-триггер лимита Free).
// Как и с фоном карты: сбой не валит создание книги.
async function copyCharacterAvatars(targetBookId: string, userId: string): Promise<void> {
  try {
    const { data: rows, error } = await supabase
      .from('characters')
      .select('id, avatar_url')
      .eq('book_id', targetBookId)
      .not('avatar_url', 'is', null);
    if (error) throw error;
    const jobs = (rows ?? []).flatMap((r) => {
      const src = storagePathFromPublicUrl(r.avatar_url, AVATAR_BUCKET);
      if (!src || src.split('/')[1]?.startsWith(`${r.id}.`)) return [];
      const ext = src.split('.').pop() ?? 'webp';
      return [{ id: r.id, src, dest: `${userId}/${r.id}.${ext}` }];
    });
    if (jobs.length === 0) return;
    await ensureAuthReady();
    const bucket = supabase.storage.from(AVATAR_BUCKET);
    const copied = await Promise.all(jobs.map(async (j) => {
      const { error: copyError } = await bucket.copy(j.src, j.dest);
      if (copyError) { Sentry.captureException(copyError, { tags: { op: 'series-copy-avatar' } }); return null; }
      return [j.id, `${bucket.getPublicUrl(j.dest).data.publicUrl}?t=${Date.now()}`] as const;
    }));
    const map = Object.fromEntries(copied.filter((c) => c !== null));
    if (Object.keys(map).length === 0) return;
    const { error: rpcError } = await supabase.rpc('remap_character_avatars', { p_book: targetBookId, p_map: map });
    if (rpcError) throw rpcError;
  } catch (e) {
    Sentry.captureException(e, { tags: { op: 'series-copy-avatars' } });
  }
}

/** «12 / 80 000 сл» или, когда цель не задана, просто «12 сл»: «/ 0» читается как ошибка. */
export function wordsOfGoalLabel(words: number, goal: number | null | undefined): string {
  const w = words.toLocaleString('ru');
  return goal && goal > 0 ? `${w} / ${goal.toLocaleString('ru')} сл` : `${w} сл`;
}

const MAP_BG_BUCKET = 'map-backgrounds';

// Фон карты у книги один, путь стабилен и перезаписывается при новой загрузке.
export function mapBackgroundPath(userId: string, bookId: string): string {
  return `${userId}/${bookId}/background`;
}

// Удаляем только свой файл книги: у продолжения, созданного до копирования фонов,
// ссылка может вести на файл источника — по своему пути его нет, удалять нечего.
// Фоново: файл без ссылки на него — мусор, а не ошибка для пользователя.
export function removeMapBackgroundFile(userId: string, bookId: string): void {
  void supabase.storage.from(MAP_BG_BUCKET).remove([mapBackgroundPath(userId, bookId)])
    .then(({ error }) => { if (error) Sentry.captureException(error, { tags: { op: 'remove-map-bg' } }); });
}

const CLEANUP_BATCH_SIZE = 25;
const CLEANUP_PAGE_SIZE = 500;
const MAX_CLEANUP_ROUNDS = 20;

// BEFORE DELETE ON public.books складывает в очередь все файлы книги (главы, фон карты,
// аватары персонажей, обложку — включая загруженные текущими и убранными соавторами),
// кроме тех, на которые ссылаются другие книги. Здесь удаляем их через Storage API.
// Фоново: сбой очистки не должен ломать удаление книги.
async function cleanupDeletedBookFiles(bookId: string): Promise<void> {
  try {
    await ensureAuthReady();
    let afterId = 0;

    for (let round = 0; round < MAX_CLEANUP_ROUNDS; round++) {
      const { data, error } = await supabase.rpc('list_book_storage_cleanup', {
        p_book: bookId,
        p_after_id: afterId,
      });
      if (error) {
        Sentry.captureException(error, { tags: { op: 'cleanup-book-files' } });
        return;
      }

      const rows = data ?? [];
      if (rows.length === 0) return;

      const lastId = rows[rows.length - 1].id;
      if (typeof lastId !== 'number' || lastId <= afterId) return;
      afterId = lastId;

      const byBucket = new Map<string, string[]>();
      for (const row of rows) {
        const list = byBucket.get(row.bucket_id);
        if (list) list.push(row.object_name);
        else byBucket.set(row.bucket_id, [row.object_name]);
      }

      for (const [bucketId, names] of byBucket) {
        const bucket = supabase.storage.from(bucketId);
        for (let i = 0; i < names.length; i += CLEANUP_BATCH_SIZE) {
          const batch = names.slice(i, i + CLEANUP_BATCH_SIZE);
          try {
            const { error: removeError } = await bucket.remove(batch);
            if (removeError) {
              Sentry.captureException(removeError, { tags: { op: 'cleanup-book-files', bucket: bucketId } });
              continue;
            }
            // Серверный ack удаляет из очереди только строки, которых уже нет в storage.objects.
            const { error: ackError } = await supabase.rpc('ack_book_storage_cleanup', {
              p_book: bookId,
              p_bucket: bucketId,
              p_names: batch,
            });
            if (ackError) {
              Sentry.captureException(ackError, { tags: { op: 'cleanup-book-files-ack', bucket: bucketId } });
            }
          } catch (e) {
            Sentry.captureException(e, { tags: { op: 'cleanup-book-files', bucket: bucketId } });
          }
        }
      }

      if (rows.length < CLEANUP_PAGE_SIZE) return;
    }
  } catch (e) {
    Sentry.captureException(e, { tags: { op: 'cleanup-book-files' } });
  }
}

// RPC копирует ссылку на фон карты, а не файл. Путь фона привязан к книге и
// перезаписывается (upsert) — без своей копии новый фон источника менял бы карту продолжения.
// Сбой копирования не валит создание книги: остаётся общая ссылка, как было до фикса.
async function copyMapBackground(targetBookId: string, userId: string): Promise<void> {
  try {
    const { data: book, error } = await supabase.from('books').select('map_bg_url').eq('id', targetBookId).single();
    if (error) throw error;
    const src = storagePathFromPublicUrl(book.map_bg_url, MAP_BG_BUCKET);
    const dest = mapBackgroundPath(userId, targetBookId);
    if (!src || src === dest) return;
    await ensureAuthReady();
    const { error: copyError } = await supabase.storage.from(MAP_BG_BUCKET).copy(src, dest);
    if (copyError) throw copyError;
    const { data } = supabase.storage.from(MAP_BG_BUCKET).getPublicUrl(dest);
    await updateBook(targetBookId, { map_bg_url: `${data.publicUrl}?t=${Date.now()}` });
  } catch (e) {
    Sentry.captureException(e, { tags: { op: 'series-copy-map-bg' } });
  }
}

export async function updateBook(id: string, patch: BookPatch): Promise<Book> {
  const { data, error } = await supabase
    .from('books')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as Book;
}

export async function uploadBookCover(userId: string, file: File): Promise<string> {
  await ensureAuthReady();
  const optimized = await optimizeImage(file, COVER_OPTS);
  const ext = optimized.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${userId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('book-covers').upload(path, optimized, { upsert: true, contentType: optimized.type });
  if (error) throw error;
  const { data } = supabase.storage.from('book-covers').getPublicUrl(path);
  return data.publicUrl;
}

export async function deleteBook(id: string): Promise<void> {
  const { error } = await supabase.from('books').delete().eq('id', id);
  if (error) throw error;
  void cleanupDeletedBookFiles(id);
}

export type WritingSnapshot = Pick<Tables<'writing_snapshots'>, 'date' | 'words' | 'written_words'>;

type WritingProgressDocKind = 'chapter' | 'draft';

export interface WritingProgressOperation {
  bookId: string;
  date: string;
  docKind: WritingProgressDocKind;
  docId: string;
  delta: number;
  operationId: string;
}

export function writingProgressArgs(params: WritingProgressOperation) {
  return {
    p_book_id: params.bookId,
    p_date: params.date,
    p_doc_kind: params.docKind,
    p_doc_id: params.docId,
    p_delta: params.delta,
    p_operation_id: params.operationId,
  };
}

export async function recordWritingProgress(params: WritingProgressOperation): Promise<number> {
  const { data, error } = await supabase.rpc('record_writing_progress_once', writingProgressArgs(params));
  if (error) throw error;
  return typeof data === 'number' ? data : 0;
}

// Плюс последний снапшот до окна: снапшоты разрежённые, без него база первой клетки = 0
// и у книги старше окна весь объём падает в один день.
export async function listWritingSnapshots(bookId: string, fromDate: string): Promise<WritingSnapshot[]> {
  const [inWindow, before] = await Promise.all([
    supabase
      .from('writing_snapshots')
      .select('date, words, written_words')
      .eq('book_id', bookId)
      .gte('date', fromDate)
      .order('date', { ascending: true }),
    supabase
      .from('writing_snapshots')
      .select('date, words, written_words')
      .eq('book_id', bookId)
      .lt('date', fromDate)
      .order('date', { ascending: false })
      .limit(1),
  ]);
  if (inWindow.error) throw inWindow.error;
  if (before.error) throw before.error;
  return [...(before.data ?? []), ...(inWindow.data ?? [])] as WritingSnapshot[];
}
