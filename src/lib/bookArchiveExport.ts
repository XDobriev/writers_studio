// Сборка полного архива книги в браузере. Описание: docs/features/book-archive.md.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ARCHIVE_DATA_FILE, ARCHIVE_TABLES, imageSources, readBook, readRow, replaceImages, writeArchive,
  type ArchiveRow, type ArchiveRows, type ArchiveTable,
} from './bookArchive';
import { getBook } from './books';
import { readDraft } from './chapterDrafts';
import type { Chapter } from './chapters';
import type { Character } from './characters';
import {
  buildCharactersAppendix, buildLocationsAppendix, buildMarkdownDoc, fetchCoverData, type BuildOpts,
} from './export';
import type { Location } from './locations';
import type { Note } from './notes';
import { listOutboxItems } from './offlineStore';
import { waitForOutbox } from './outboxWait';
import { isPlanLimitRejected } from './planLimitRejections';
import { DbError } from './repository';
import { ensureAuthReady, supabase, type Book } from './supabase';
import { isNavigatorOffline } from './useOnlineStatus';

// Имя таблицы здесь динамическое, как в repository.ts.
const db = supabase as unknown as SupabaseClient;

/** Меньше потолка ответа PostgREST (1000 строк): обычный список молча обрывается на нём. */
const PAGE = 500;
/** Главы тяжёлые: одним ответом роман на сотни глав не отдать. */
const TEXT_PAGE = 40;
const DOWNLOADS = 4;

type DbRow = Record<string, unknown> & { id: string };

async function readAll(table: ArchiveTable, bookId: string): Promise<DbRow[]> {
  const size = table === 'chapters' || table === 'draft_scenes' ? TEXT_PAGE : PAGE;
  const rows: DbRow[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select('*').eq('book_id', bookId)
      .order('id').range(rows.length, rows.length + size - 1);
    if (error) throw new DbError(error.message, error.code, table);
    rows.push(...(data as DbRow[]));
    if (data.length < size) return rows;
  }
}

/** Тот же порядок, что видит автор; у заметок при равных местах новые выше. */
function inBookOrder(table: ArchiveTable, rows: DbRow[]): DbRow[] {
  const newestFirst = table === 'notes' ? -1 : 1;
  const at = (row: DbRow) => String(row.created_at ?? '');
  return rows.sort((a, b) =>
    (Number(a.position ?? 0) - Number(b.position ?? 0)) || newestFirst * at(a).localeCompare(at(b)));
}

const README = `Это полный архив книги из Авторской студии (avtorstudio.com).

Рукопись.md — весь текст глав, коротко о героях и местах, заметки. Открывается любым редактором.
Отношения героев, их предыстория и рабочие заметки, хронология, энциклопедия и дороги на карте лежат только в ${ARCHIVE_DATA_FILE}.
images — обложка, карта, портреты и картинки из глав.
${ARCHIVE_DATA_FILE} — всё содержимое книги для восстановления. Не меняйте его.

Как восстановить книгу: откройте в студии свою полку, нажмите «Импорт» и выберите этот ZIP целиком.
Создастся новая книга, прежняя не изменится.
`;

export const UNSENT_EDITS = 'Последние правки ещё не дошли до сервера, и в архив они не попали бы. Дождитесь отправки и повторите.';

export interface BuiltArchive {
  blob: Blob;
  /** Картинки, которые не скачались: в архиве вместо них остались ссылки. */
  missing: number;
  /** Герои, события и статьи, которых сервер не принял из-за лимита тарифа: в архиве их нет. */
  rejected: number;
}

export async function buildBookArchive(bookId: string, now = new Date()): Promise<BuiltArchive> {
  if (isNavigatorOffline()) throw new Error('Для архива нужен интернет: книга собирается с сервера целиком.');
  if ((await waitForOutbox(bookId, (item) => !isPlanLimitRejected(item))).length) throw new Error(UNSENT_EDITS);
  const queued = await listOutboxItems(bookId);
  await ensureAuthReady();

  const [source, ...lists] = await Promise.all([
    getBook(bookId), ...ARCHIVE_TABLES.map(async (table) => inBookOrder(table, await readAll(table, bookId))),
  ]);
  const raw = Object.fromEntries(ARCHIVE_TABLES.map((table, i) => [table, lists[i]])) as Record<ArchiveTable, DbRow[]>;
  // Набранное, что не дошло даже до очереди: его отправит редактор, когда откроет главу.
  const unsaved = [...raw.chapters, ...raw.draft_scenes].find((row) => {
    const draft = readDraft(row.id);
    return draft !== null && draft.content !== row.content;
  });
  if (unsaved) {
    throw new Error(`В «${(unsaved.title as string).trim() || 'Без названия'}» есть текст, который ещё не дошёл до сервера. Откройте её в редакторе, дождитесь сохранения и повторите.`);
  }
  const rows = Object.fromEntries(
    ARCHIVE_TABLES.map((table) => [table, raw[table].map((row) => readRow(table, row))]),
  ) as ArchiveRows;
  const book = readBook(source as unknown as Record<string, unknown>);

  const texts = [...rows.chapters, ...rows.draft_scenes];
  const urls = new Set([
    book.cover, book.map_bg_url, ...rows.characters.map((c) => c.avatar_url as string | null),
    ...texts.flatMap((row) => imageSources(row.content as string)),
  ].filter((url): url is string => !!url && /^https?:/.test(url)));

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const paths = new Map<string, string>();
  const queue = [...urls];
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      const image = await fetchCoverData(url);
      if (!image) continue;
      const path = `images/${paths.size + 1}.${image.ext}`;
      paths.set(url, path);
      // JPEG, PNG и WebP уже сжаты.
      zip.file(path, image.data, { compression: 'STORE' });
    }
  };
  await Promise.all(Array.from({ length: DOWNLOADS }, worker));

  const local = (url: string) => paths.get(url) ?? url;
  const localText = (row: ArchiveRow): ArchiveRow => ({ ...row, content: replaceImages(row.content as string, local) });
  const localOrNull = (url: unknown) => (typeof url === 'string' ? local(url) : null);
  zip.file(ARCHIVE_DATA_FILE, writeArchive({
    book: { ...book, cover: local(book.cover), map_bg_url: localOrNull(book.map_bg_url) },
    rows: {
      ...rows,
      chapters: rows.chapters.map(localText),
      draft_scenes: rows.draft_scenes.map(localText),
      characters: rows.characters.map((c) => ({ ...c, avatar_url: localOrNull(c.avatar_url) })),
    },
  }, now));

  const readable: BuildOpts = {
    includeChapterTitles: true, includeTitlePage: true, language: 'ru-RU', paragraphStyle: 'indent',
    includeNotes: true, notes: raw.notes as unknown as Note[],
    appendices: [
      buildCharactersAppendix(raw.characters as unknown as Character[]),
      buildLocationsAppendix(raw.locations as unknown as Location[], { includeRole: true }),
    ].filter((a) => a !== null),
  };
  zip.file('Рукопись.md', buildMarkdownDoc(source as Book, raw.chapters as unknown as Chapter[], readable, local));
  if (raw.draft_scenes.length) {
    zip.file('Сцены вне глав.md', buildMarkdownDoc(
      source as Book, raw.draft_scenes as unknown as Chapter[], { ...readable, includeNotes: false, appendices: [] }, local,
    ));
  }
  zip.file('Прочитай меня.txt', README);

  return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), missing: urls.size - paths.size, rejected: queued.length };
}
