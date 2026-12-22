import { supabase } from './supabase';
import type { Tables } from './database.types';
import type { ChapterType } from './chapterNumbering';
import { clearDraft, readDraft } from './chapterDrafts';
import {
  deleteCachedChapterContent,
  dismissOfflineConflictByChapter,
  getCachedChapterContent,
  getOutboxItem,
  putCachedChapterContent,
  recordOfflineConflict,
  removeOutboxItem,
  watchOfflineWipe,
} from './offlineStore';
import { offlineChapters } from './offlineEntities';
import { isNavigatorOffline } from './useOnlineStatus';
import { createVersion } from './versions';
import { announceChapterSaved } from './chapterSignal';

export type ChapterStatus = 'draft' | 'progress' | 'done';
export type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

// Выведено из БД (Tables<'chapters'>); status сужен до union.
export type Chapter = Omit<Tables<'chapters'>, 'status'> & { status: ChapterStatus };

export type ChapterMeta = Omit<Chapter, 'content'>;
export type ChapterPatch = Partial<Pick<Chapter, 'title' | 'content' | 'words' | 'status' | 'position' | 'synopsis'>>;

export interface ChapterActions {
  onSelectChapter?: (id: string) => void;
  /** Главу открыли с клавиатуры (Enter, Space): редактор переводит курсор в её текст (B-52). */
  onOpenedByKeyboard?: (id: string) => void;
  onCreateChapter?: () => void;
  onStatusChange?: (id: string, status: ChapterStatus) => void;
  onTypeChange?: (id: string, type: ChapterType) => void;
  onDeleteChapter?: (id: string) => void;
  onChapterHover?: (id: string) => void;
}

export const READING_WPM = 200;

const BLOCK_TAG_RE = /<\/?(?:p|div|h[1-6]|li|ul|ol|blockquote|br|hr|td|th|tr|table|thead|tbody|tfoot|pre|img|section|article|header|footer|aside|figure|figcaption|dt|dd|dl)(?:\s[^>]*)?\/?>/gi;
const INVISIBLE_CHARS_RE = /[\u00AD\u200B\u200C\u200D\uFEFF]/g;
const HTML_ENTITY_RE = /&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  shy: '',
  zerowidthspace: '',
  zwnj: '',
  zwj: '',
  nbhy: '\u2011',
  mdash: '—',
  ndash: '–',
  minus: '−',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  bdquo: '„',
  copy: '©',
  reg: '®',
  trade: '™',
  thinsp: ' ',
  ensp: ' ',
  emsp: ' ',
  // Часто встречающиеся латинские буквы с диакритикой в импортированном HTML
  aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï',
  ntilde: 'ñ',
  oacute: 'ó', ograve: 'ò', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', oelig: 'œ',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  yacute: 'ý', yuml: 'ÿ',
  szlig: 'ß',
};

function decodeHtmlEntity(match: string, hex?: string, dec?: string, named?: string): string {
  if (hex) {
    const code = parseInt(hex, 16);
    if (code === 0x00AD || code === 0x200B || code === 0x200C || code === 0x200D || code === 0xFEFF) return '';
    return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ' ';
  }
  if (dec) {
    const code = parseInt(dec, 10);
    if (code === 173 || code === 8203 || code === 8204 || code === 8205 || code === 65279) return '';
    return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ' ';
  }
  if (named) {
    const lower = named.toLowerCase();
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower];
    return ' ';
  }
  return match;
}

export function countWords(html: string): number {
  if (!html) return 0;
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(BLOCK_TAG_RE, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(HTML_ENTITY_RE, decodeHtmlEntity)
    .replace(INVISIBLE_CHARS_RE, '');
  const matches = text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-\u2011][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu);
  return matches ? matches.length : 0;
}

export function countChars(html: string): number {
  if (!html) return 0;
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(HTML_ENTITY_RE, decodeHtmlEntity)
    .replace(INVISIBLE_CHARS_RE, '');
  return text.length;
}

// Полный список с контентом — только для экспорта
export async function listChapters(bookId: string): Promise<Chapter[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select('*')
    .eq('book_id', bookId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Chapter[];
}

const META_COLUMNS = 'id, book_id, user_id, title, position, synopsis, words, status, created_at, updated_at';

// Только метаданные — для сайдбара, списков, дашборда (без контента)
export async function listChaptersMeta(bookId: string): Promise<ChapterMeta[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select(META_COLUMNS)
    .eq('book_id', bookId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ChapterMeta[];
}

// Контент конкретной главы — загружать только при открытии
export async function getChapterContent(id: string): Promise<{ id: string; content: string; updated_at?: string }> {
  const { data, error } = await supabase
    .from('chapters')
    .select('id, content, updated_at')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data as { id: string; content: string; updated_at?: string };
}

/** Текст главы вместе с updated_at, которому он соответствует (если он известен). */
export interface ChapterText {
  id: string;
  content: string;
  updatedAt?: string | null;
  /** Текст взят из локального черновика: на сервере его может не быть, а updatedAt — версия, поверх которой он набран. */
  fromDraft?: boolean;
}

async function readLocalChapterFallback(id: string): Promise<ChapterText | null> {
  const outbox = await getOutboxItem(offlineChapters.key(id));
  if (outbox?.kind === 'chapter_create') {
    return { id, content: outbox.payload.content };
  }
  if (outbox?.kind === 'chapter_update' && outbox.patch.content !== undefined) {
    return { id, content: outbox.patch.content, updatedAt: outbox.baseUpdatedAt };
  }
  const cached = await getCachedChapterContent(id);
  if (cached) return { id, content: cached.content, updatedAt: cached.updatedAt };
  const draft = readDraft(id);
  if (draft) return { id, content: draft.content, updatedAt: draft.base, fromDraft: true };
  return null;
}

// Загрузка контента с поддержкой офлайна (IndexedDB + outbox + localStorage-черновик).
// Если в outbox уже есть несинхронизированный текст этой главы — возвращаем именно его,
// чтобы сетевой ответ не откатил локальные правки до завершения синхронизации.
export async function getChapterContentOfflineAware(
  id: string,
  bookId?: string,
): Promise<ChapterText> {
  const wiped = watchOfflineWipe();
  const pending = await getOutboxItem(offlineChapters.key(id));
  if (pending?.kind === 'chapter_create') {
    return { id, content: pending.payload.content };
  }
  if (pending?.kind === 'chapter_update' && pending.patch.content !== undefined) {
    return { id, content: pending.patch.content, updatedAt: pending.baseUpdatedAt };
  }

  const offline = isNavigatorOffline();
  if (offline) {
    const local = await readLocalChapterFallback(id);
    if (local) return local;
    throw new Error('Глава ещё не загружена для офлайн-работы. Откройте книгу при подключении к сети.');
  }

  try {
    const data = await getChapterContent(id);
    const latestPending = await getOutboxItem(offlineChapters.key(id));
    if (latestPending?.kind === 'chapter_create') {
      return { id, content: latestPending.payload.content };
    }
    if (latestPending?.kind === 'chapter_update' && latestPending.patch.content !== undefined) {
      return { id, content: latestPending.patch.content, updatedAt: latestPending.baseUpdatedAt };
    }
    if (!wiped()) void putCachedChapterContent({
      id: data.id,
      bookId: bookId ?? '',
      content: data.content,
      updatedAt: data.updated_at ?? null,
      cachedAt: Date.now(),
    });
    return { id: data.id, content: data.content, updatedAt: data.updated_at };
  } catch (err) {
    const local = await readLocalChapterFallback(id);
    if (local) return local;
    throw err;
  }
}

// Пакетная загрузка контента глав для фонового кэширования книги в IndexedDB.
export async function listChaptersContentByIds(
  bookId: string,
  ids: string[],
): Promise<Array<{ id: string; content: string; updated_at: string }>> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('chapters')
    .select('id, content, updated_at')
    .eq('book_id', bookId)
    .in('id', ids);
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; content: string; updated_at: string }>;
}

export async function createChapter(
  bookId: string,
  userId: string,
  patch: {
    id?: string;
    title?: string;
    position?: number;
    content?: string;
    words?: number;
    status?: ChapterStatus;
    synopsis?: string;
  } = {},
): Promise<Chapter> {
  const wiped = watchOfflineWipe();
  const { data, error } = await supabase
    .from('chapters')
    .insert({
      ...(patch.id !== undefined && { id: patch.id }),
      book_id: bookId,
      user_id: userId,
      title: patch.title ?? 'Без названия',
      position: patch.position ?? 0,
      ...(patch.content !== undefined && { content: patch.content }),
      ...(patch.words !== undefined && { words: patch.words }),
      ...(patch.status !== undefined && { status: patch.status }),
      ...(patch.synopsis !== undefined && { synopsis: patch.synopsis }),
    })
    .select('*')
    .single();
  // Идемпотентность при повторной отправке офлайн-создания (client-side UUID уже вставлен).
  if (error && patch.id && (error as { code?: string }).code === '23505') {
    const { id, ...fields } = patch;
    const { data: server, error: readError } = await supabase
      .from('chapters')
      .select('content, created_at, updated_at')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw readError;
    if (!server) throw error;
    // updated_at ≠ created_at: после вставки главу меняли, и это может быть чужой текст.
    if (server.updated_at !== server.created_at && server.content
      && fields.content !== undefined && server.content !== fields.content) {
      const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      const versionLabel = `Из другого окна · ${time}`;
      await createVersion(id, userId, server.content, countWords(server.content), 'manual', versionLabel);
      if (!wiped()) await recordOfflineConflict({
        bookId,
        chapterId: id,
        chapterTitle: fields.title ?? 'Глава',
        versionLabel,
        createdAt: Date.now(),
      });
    }
    // Условие по updated_at: пишем только поверх той строки, которую проверили.
    const written = await supabase
      .from('chapters')
      .update(fields)
      .eq('id', id)
      .eq('updated_at', server.updated_at)
      .select('*')
      .single();
    if (written.error) throw written.error;
    return written.data as Chapter;
  }
  if (error) throw error;
  return data as Chapter;
}

// Прокси Supabase на VPS принимает тело запроса до 5 МБ (client_max_body_size в nginx).
const BULK_BATCH_BYTES = 3 * 1024 * 1024;

export interface ChapterBulkItem {
  title: string;
  content?: string;
  words?: number;
  synopsis?: string;
  position?: number;
  status?: ChapterStatus;
}

/**
 * Массовая вставка глав (импорт рукописи или инициализация структуры):
 * строго требует bookId, userId и список элементов единой схемы.
 */
export async function createChaptersBulk(
  bookId: string,
  userId: string,
  items: ChapterBulkItem[],
): Promise<ChapterMeta[]> {
  // В пакетной вставке колонка нужна либо всем строкам, либо никому.
  const withStatus = items.some((it) => it.status);
  const rows = items.map((it, i) => ({
    ...(withStatus && { status: it.status ?? 'draft' }),
    book_id: bookId,
    user_id: userId,
    title: it.title,
    content: it.content ?? '',
    words: it.words ?? 0,
    synopsis: it.synopsis ?? '',
    position: it.position ?? i,
  }));

  const batches: (typeof rows)[] = [];
  let cur: typeof rows = [];
  let size = 0;
  for (const r of rows) {
    const s = new Blob([JSON.stringify(r)]).size;
    if (cur.length && size + s > BULK_BATCH_BYTES) { batches.push(cur); cur = []; size = 0; }
    cur.push(r);
    size += s;
  }
  if (cur.length) batches.push(cur);
  const out: ChapterMeta[] = [];
  for (const batch of batches) {
    const { data, error } = await supabase
      .from('chapters')
      .insert(batch)
      .select('id, book_id, user_id, title, position, synopsis, words, status, created_at, updated_at');
    if (error) throw error;
    out.push(...((data ?? []) as ChapterMeta[]));
  }
  return out.sort((a, b) => a.position - b.position);
}

// С expectedUpdatedAt пишет только поверх этой версии: иначе ошибка, а не тихая перезапись того,
// что записали тем временем.
export async function updateChapter(id: string, patch: ChapterPatch, expectedUpdatedAt?: string | null): Promise<Chapter> {
  let q = supabase.from('chapters').update(patch).eq('id', id);
  if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await q.select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Главу изменили или удалили, пока шла запись. Повторите ещё раз.');
  if (patch.content !== undefined) announceChapterSaved(id);
  return data as Chapter;
}

// Автосохранение: в ответ только метаданные (без эха контента — источник правды
// для текста в редакторе, а не ответ сервера). С expectedUpdatedAt — оптимистичная
// блокировка: null = 0 строк, глава изменилась (или удалена) с момента загрузки.
export async function updateChapterMeta(
  id: string,
  patch: ChapterPatch,
  expectedUpdatedAt?: string | null,
): Promise<ChapterMeta | null> {
  let q = supabase.from('chapters').update(patch).eq('id', id);
  if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await q.select(META_COLUMNS).maybeSingle();
  if (error) throw error;
  if (data && patch.content !== undefined) announceChapterSaved(id);
  return (data as ChapterMeta | null) ?? null;
}

/** Текст главы, только если её меняли после `since`; иначе null — ничего не скачивается. */
export async function getChapterStateIfChanged(id: string, since: string): Promise<{ content: string; updated_at: string } | null> {
  const { data, error } = await supabase
    .from('chapters')
    .select('content, updated_at')
    .eq('id', id)
    .neq('updated_at', since)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getChapterState(id: string): Promise<{ content: string; updated_at: string } | null> {
  const { data, error } = await supabase
    .from('chapters')
    .select('content, updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function deleteChapter(id: string): Promise<void> {
  const { error } = await supabase.from('chapters').delete().eq('id', id);
  if (error) throw error;
  forgetDeletedChapter(id);
}

/** Всё, что устройство держит об удалённой главе. */
export function forgetDeletedChapter(id: string): void {
  clearDraft(id);
  void deleteCachedChapterContent(id);
  void removeOutboxItem(offlineChapters.key(id));
  void dismissOfflineConflictByChapter(id);
}

export async function reorderChapters(updates: { id: string; position: number }[]): Promise<void> {
  if (updates.length === 0) return;
  const { error } = await supabase.rpc('reorder_chapters', { updates });
  if (error) throw error;
}

export async function renumberChapters(updates: Array<{ id: string; title: string; book_id?: string; user_id?: string }>): Promise<void> {
  if (updates.length === 0) return;
  const results = await Promise.all(updates.map((u) => supabase.from('chapters').update({ title: u.title }).eq('id', u.id)));
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;
}
