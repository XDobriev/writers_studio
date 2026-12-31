// Формат полного архива книги: что в нём лежит, как читается и чем проверяется.
// Описание: docs/features/book-archive.md. Сборка — bookArchiveExport.ts, восстановление — bookArchiveRestore.ts.
import type { PlanLimits } from './profiles';

const ARCHIVE_FORMAT = 'avtorstudio-book';
/** Растёт, только если старый код не сможет прочитать новый архив. Новое поле версию не меняет. */
export const ARCHIVE_VERSION = 1;
export const ARCHIVE_DATA_FILE = 'archive.json';

type Field =
  | { kind: 'text' | 'html' | 'words' | 'flag' | 'strings' | 'image' }
  | { kind: 'textOrNull' | 'numberOrNull' | 'date' }
  | { kind: 'number'; fallback: number }
  | { kind: 'oneOf'; values: readonly string[] }
  | { kind: 'ref'; table: string; optional?: boolean }
  | { kind: 'refs'; table: string };

const text: Field = { kind: 'text' };
const textOrNull: Field = { kind: 'textOrNull' };
const flag: Field = { kind: 'flag' };
const numberOrNull: Field = { kind: 'numberOrNull' };
const oneOf = (...values: string[]): Field => ({ kind: 'oneOf', values });
const ref = (table: string): Field => ({ kind: 'ref', table });
const refOrNull = (table: string): Field => ({ kind: 'ref', table, optional: true });

/**
 * Таблицы и поля архива. Порядок важен: строка ссылается только на таблицы выше, в нём же идёт запись в базу.
 * Незнакомое значение в `oneOf` заменяется первым. Новая колонка с текстом автора должна попасть сюда,
 * иначе архив её потеряет: за этим следит `bookArchive.test.ts`.
 */
const SCHEMA = {
  chapters: { title: text, content: { kind: 'html' }, synopsis: text, status: oneOf('draft', 'progress', 'done'), words: { kind: 'words' } },
  draft_scenes: { title: text, content: { kind: 'html' }, words: { kind: 'words' } },
  characters: {
    name: text, aliases: { kind: 'strings' }, role: oneOf('minor', 'secondary', 'protagonist'), age: numberOrNull, quote: text,
    appearance: text, personality: text, interior_life: text, exterior_life: text, gap: text, backstory: text, notes: text,
    avatar_url: { kind: 'image' },
  },
  chapter_characters: { chapter_id: ref('chapters'), character_id: ref('characters'), is_pov: flag, auto_detected: flag, manually_added: flag },
  character_relationships: {
    char_a_id: ref('characters'), char_b_id: ref('characters'), label_a: text, label_b: text, is_secret: flag,
  },
  character_relationship_events: {
    relationship_id: ref('character_relationships'), chapter_id: refOrNull('chapters'), chapter_title: text,
    label_a: text, label_b: text, is_secret: flag, note: text,
  },
  locations: {
    name: text, description: text, type: oneOf('other', 'city', 'village', 'forest', 'sea', 'castle'), role: text,
    size: { kind: 'number', fallback: 1 }, x: numberOrNull, y: numberOrNull,
  },
  location_connections: {
    from_id: ref('locations'), to_id: ref('locations'), label: text, style: oneOf('road', 'river', 'path', 'border'),
  },
  map_stamps: {
    type: oneOf('mountain', 'hills', 'forest', 'tree', 'lake', 'desert', 'snow', 'swamp', 'ruins', 'cave'),
    size: { kind: 'number', fallback: 1 }, x: { kind: 'number', fallback: 0 }, y: { kind: 'number', fallback: 0 },
  },
  notes: {
    chapter_id: refOrNull('chapters'), kind: oneOf('idea', 'question', 'todo', 'important', 'custom'), text,
    custom_color: textOrNull, custom_label: textOrNull, created_at: { kind: 'date' },
  },
  timeline_events: {
    chapter_id: refOrNull('chapters'), title: text, description: text, type: oneOf('plot', 'character', 'world', 'other'), era: text,
    character_ids: { kind: 'refs', table: 'characters' }, location_id: refOrNull('locations'),
  },
  encyclopedia_articles: { title: text, aliases: { kind: 'strings' }, category: textOrNull, body: text, match_lowercase: flag },
} as const satisfies Record<string, Record<string, Field>>;

export type ArchiveTable = keyof typeof SCHEMA;
export type ArchiveRow = { id: string } & Record<string, unknown>;
export type ArchiveRows = Record<ArchiveTable, ArchiveRow[]>;

export const ARCHIVE_TABLES = Object.keys(SCHEMA) as ArchiveTable[];
/** Порядок этих строк виден автору: при записи `position` ставится по месту в архиве. */
export const ORDERED_TABLES: ReadonlySet<ArchiveTable> =
  new Set(['chapters', 'draft_scenes', 'characters', 'locations', 'notes', 'timeline_events']);

export const archiveFields = (table: ArchiveTable): Record<string, Field> => SCHEMA[table];

export interface ArchiveBook {
  title: string;
  author: string | null;
  genre: string | null;
  genres: string[];
  goal: number;
  daily_goal: number;
  /** Цвет обложки или путь к картинке в архиве. */
  cover: string;
  map_bg_url: string | null;
  map_template: string | null;
}

export interface BookArchive {
  book: ArchiveBook;
  rows: ArchiveRows;
}

export const isArchiveFileName = (name: string): boolean => /\.zip$/i.test(name);

/** Картинка внутри архива, а не ссылка в сеть. */
export const isArchiveImage = (value: unknown): value is string =>
  typeof value === 'string' && /^images\/[\w.-]+$/.test(value);

const asText = (value: unknown): string => (typeof value === 'string' ? value.replaceAll('\0', '') : '');
const asNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.map(asText).filter(Boolean) : []);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readField(field: Field, value: unknown): unknown {
  switch (field.kind) {
    case 'text':
    case 'html': return asText(value);
    case 'textOrNull': return asText(value) || null;
    case 'image': return asText(value) || null;
    case 'words': return Math.max(0, Math.round(asNumber(value) ?? 0));
    case 'flag': return value === true;
    case 'strings':
    case 'refs': return asStrings(value);
    case 'numberOrNull': return asNumber(value);
    case 'number': return asNumber(value) ?? field.fallback;
    case 'date': return Number.isNaN(Date.parse(asText(value))) ? new Date().toISOString() : asText(value);
    case 'oneOf': return field.values.includes(asText(value)) ? value : field.values[0];
    case 'ref': return asText(value) || null;
  }
}

/** Только поля архива: чужие ключи, владелец и служебные колонки отбрасываются. */
export function readRow(table: ArchiveTable, raw: Record<string, unknown>): ArchiveRow {
  const row: ArchiveRow = { id: asText(raw.id) };
  for (const [name, field] of Object.entries(archiveFields(table))) row[name] = readField(field, raw[name]);
  return row;
}

export function readBook(raw: Record<string, unknown>): ArchiveBook {
  return {
    title: asText(raw.title).trim().slice(0, 120) || 'Без названия',
    author: asText(raw.author) || null,
    genre: asText(raw.genre) || null,
    genres: asStrings(raw.genres),
    goal: Math.max(0, Math.round(asNumber(raw.goal) ?? 0)),
    daily_goal: Math.max(0, Math.round(asNumber(raw.daily_goal) ?? 0)),
    cover: asText(raw.cover),
    map_bg_url: asText(raw.map_bg_url) || null,
    map_template: asText(raw.map_template) || null,
  };
}

/** Строка без своего родителя в базу не запишется: убирается, а необязательная ссылка становится пустой. */
function dropBroken(rows: ArchiveRows): ArchiveRows {
  const ids = {} as Record<string, Set<string>>;
  const out = {} as ArchiveRows;
  for (const table of ARCHIVE_TABLES) {
    const seen = new Set<string>();
    const refs = Object.entries(archiveFields(table)).flatMap(([name, field]) => (field.kind === 'ref' ? [{ name, field }] : []));
    out[table] = rows[table].flatMap((row) => {
      if (!row.id || seen.has(row.id)) return [];
      const next = { ...row };
      for (const [name, field] of Object.entries(archiveFields(table))) {
        if (field.kind === 'refs') next[name] = (next[name] as string[]).filter((id) => ids[field.table].has(id));
      }
      for (const { name, field } of refs) {
        if (ids[field.table].has(next[name] as string)) continue;
        if (!field.optional) return [];
        next[name] = null;
      }
      seen.add(row.id);
      return [next];
    });
    ids[table] = seen;
  }
  return out;
}

export function writeArchive({ book, rows }: BookArchive, savedAt: Date): string {
  return JSON.stringify({ format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, savedAt: savedAt.toISOString(), book, ...rows }, null, 1);
}

export const NOT_ARCHIVE = 'Это не архив книги из Авторской студии. Скачать его можно на странице экспорта: «Полный архив».';
const BROKEN_ARCHIVE = 'Архив повреждён: не получилось прочитать содержимое книги. Попробуйте скачать его заново.';

export function parseArchive(json: string): BookArchive {
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new Error(BROKEN_ARCHIVE); }
  if (!isObject(data) || data.format !== ARCHIVE_FORMAT) throw new Error(NOT_ARCHIVE);
  if (typeof data.version !== 'number' || !isObject(data.book)) throw new Error(BROKEN_ARCHIVE);
  if (data.version > ARCHIVE_VERSION) {
    throw new Error('Архив сделан в более новой версии студии. Закройте все её вкладки, откройте заново и повторите.');
  }
  const rows = {} as ArchiveRows;
  for (const table of ARCHIVE_TABLES) {
    const list = data[table] ?? [];
    if (!Array.isArray(list) || !list.every(isObject)) throw new Error(BROKEN_ARCHIVE);
    rows[table] = list.map((raw) => readRow(table, raw));
  }
  return { book: readBook(data.book), rows: dropBroken(rows) };
}

/** Что останется при лимитах тарифа: первые герои, события и статьи, а со снятыми героями уходят их отношения. */
export function fitToPlan(archive: BookArchive, limits: PlanLimits): BookArchive {
  const { characters, timeline_events: events, encyclopedia_articles: articles } = archive.rows;
  if (characters.length <= limits.maxCharacters && events.length <= limits.maxTimelineEvents && articles.length <= limits.maxArticles) return archive;
  return {
    ...archive,
    rows: dropBroken({
      ...archive.rows,
      characters: characters.slice(0, limits.maxCharacters),
      timeline_events: events.slice(0, limits.maxTimelineEvents),
      encyclopedia_articles: articles.slice(0, limits.maxArticles),
    }),
  };
}

/**
 * Новые id для новой книги: архив можно восстановить рядом с исходной.
 * Пара отношений хранится с меньшим id слева, поэтому подписи сторон переезжают вместе с героями.
 */
export function withNewIds(rows: ArchiveRows, newId: () => string): ArchiveRows {
  const ids = new Map<string, string>();
  const key = (table: string, id: unknown) => `${table}:${id as string}`;
  for (const table of ARCHIVE_TABLES) for (const row of rows[table]) ids.set(key(table, row.id), newId());

  const out = {} as ArchiveRows;
  for (const table of ARCHIVE_TABLES) {
    const fields = Object.entries(archiveFields(table));
    out[table] = rows[table].map((row) => {
      const next: ArchiveRow = { ...row, id: ids.get(key(table, row.id))! };
      for (const [name, field] of fields) {
        if (field.kind === 'refs') next[name] = (row[name] as string[]).map((id) => ids.get(key(field.table, id))!);
        if (field.kind === 'ref' && row[name] !== null) next[name] = ids.get(key(field.table, row[name]))!;
      }
      return next;
    });
  }

  const swapped = new Set<unknown>();
  const swapLabels = (row: ArchiveRow) => ({ ...row, label_a: row.label_b, label_b: row.label_a });
  out.character_relationships = out.character_relationships.map((row) => {
    if ((row.char_a_id as string) < (row.char_b_id as string)) return row;
    swapped.add(row.id);
    return { ...swapLabels(row), char_a_id: row.char_b_id, char_b_id: row.char_a_id };
  });
  out.character_relationship_events = out.character_relationship_events.map((row) => (swapped.has(row.relationship_id) ? swapLabels(row) : row));
  return out;
}

const IMG_SRC_RE = /(<img\b[^>]*?\ssrc=")([^"]*)(")/g;

/** Адреса картинок в HTML главы; `null` убирает картинку целиком. */
export function replaceImages(html: string, replace: (src: string) => string | null): string {
  const removed: string[] = [];
  const out = html.replace(IMG_SRC_RE, (whole, before: string, src: string, after: string) => {
    const next = replace(src.replaceAll('&amp;', '&'));
    if (next === null) { removed.push(src); return whole; }
    return before + next.replaceAll('&', '&amp;').replaceAll('"', '&quot;') + after;
  });
  if (!removed.length) return out;
  return out.replace(/<img\b[^>]*>/g, (tag) => (removed.some((src) => tag.includes(` src="${src}"`)) ? '' : tag));
}

export function imageSources(html: string): string[] {
  return Array.from(html.matchAll(IMG_SRC_RE), (m) => m[2].replaceAll('&amp;', '&'));
}
