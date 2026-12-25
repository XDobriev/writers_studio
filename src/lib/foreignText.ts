// Правка персонажа, события, локации, заметки или статьи не затирает молча текст с другого устройства.
// Если в длинном поле на сервере не то, что форма показывала до правки (`seen`), чужой вариант
// сначала сохраняется заметкой «Копия», и только потом пишется свой. Копия не записалась —
// свой текст тоже не пишется и остаётся в очереди повтора.

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { DbError, type Repository } from './repository';
import { derivedId } from './derivedId';
import { containsWhole } from './textContainment';
import { LONG_TEXT_FIELDS, longTextOf, type LongTextTable, type SeenText } from './longText';
import { recordOfflineConflict, watchOfflineWipe } from './offlineStore';

/** `detail: { bookId }` — чужой вариант только что сохранён копией. */
export const FOREIGN_TEXT_EVENT = 'avtorstudio:foreign-text-kept';

// Колонки здесь динамические, как и в repository.ts.
const db = supabase as unknown as SupabaseClient;

/** Начало текста заметки, в которую уходит чужой вариант. */
export const FOREIGN_NOTE_PREFIX = 'Вариант из другого окна';

/** Сколько раз перечитываем строку, если её меняют прямо во время записи. */
const ATTEMPTS = 3;

type ServerRow = Record<string, unknown> & { id: string; book_id: string; updated_at?: string };

function entityName(table: LongTextTable, row: ServerRow): string {
  if (table === 'notes') return 'Заметка';
  if (table === 'timeline_events') return `Событие «${row.title || 'Без названия'}»`;
  if (table === 'encyclopedia_articles') return `Статья «${row.title || 'Без названия'}»`;
  if (table === 'locations') return `Локация «${row.name || 'Без названия'}»`;
  return `Персонаж «${row.name || 'Без имени'}»`;
}

async function keepCopy(table: LongTextTable, row: ServerRow, field: string): Promise<void> {
  const wiped = watchOfflineWipe();
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new Error('Auth session not ready');

  const theirs = row[field] as string;
  const name = entityName(table, row);
  const label = (LONG_TEXT_FIELDS[table] as Record<string, string>)[field];
  const where = table === 'notes' ? name : `${name} · ${label}`;
  const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const { error } = await db.from('notes').insert({
    id: await derivedId(`${table}:${row.id}:${field}:${theirs}`),
    book_id: row.book_id,
    user_id: userId,
    kind: 'custom',
    custom_label: 'Копия',
    custom_color: 'important',
    text: `${FOREIGN_NOTE_PREFIX}, ${time}\n${where}\n\n${theirs}`,
    position: 0,
    ...(table === 'notes' && row.chapter_id ? { chapter_id: row.chapter_id } : {}),
  });
  // 23505: эту копию уже сохранила прошлая попытка или другая вкладка.
  if (error && error.code !== '23505') throw new DbError(error.message, error.code, 'notes');

  if (wiped()) return;
  await recordOfflineConflict({
    bookId: row.book_id,
    kind: 'note',
    chapterId: row.id,
    chapterTitle: name,
    versionLabel: `заметка «Копия», ${time}`,
    createdAt: Date.now(),
  });
}

/**
 * `repo.update` с проверкой длинных полей. `seen` — что форма показывала до правки;
 * без него (очередь прошлой версии) любой непустой чужой текст, не вошедший в наш, копируется.
 */
export async function updateKeepingForeignText<T>(
  repo: Repository<T>,
  table: LongTextTable,
  id: string,
  patch: object,
  seen: SeenText = {},
): Promise<T> {
  const ours = longTextOf(table, patch);
  if (Object.keys(ours).length === 0) return repo.update(id, patch as Partial<T>);

  const wiped = watchOfflineWipe();
  let keptInBook: string | null = null;
  let missedAt: string | undefined;
  // Та же ошибка, что у repo.update: синк по ней убирает правку, которую некуда применить.
  const rejected = () => new DbError('Запись не принята', 'PGRST116', table);
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const { data, error } = await db.from(table).select('*').eq('id', id).maybeSingle();
      if (error) throw new DbError(error.message, error.code, table);
      const server = data as ServerRow | null;
      // Строки нет, либо она та же, а запись не прошла: не гонка, а отказ (права).
      if (!server || (missedAt && server.updated_at === missedAt)) throw rejected();

      for (const [field, text] of Object.entries(ours)) {
        const theirs = server[field];
        if (typeof theirs !== 'string' || !theirs.trim()) continue;
        if (theirs === seen[field] || containsWhole(text, theirs)) continue;
        await keepCopy(table, server, field);
        keptInBook = server.book_id;
      }

      // Условие по updated_at: пишем только поверх той строки, которую проверили.
      // У заметок колонки может ещё не быть — тогда без условия.
      let query = db.from(table).update(patch as Record<string, unknown>).eq('id', id);
      if (server.updated_at) query = query.eq('updated_at', server.updated_at);
      const written = await query.select('*').maybeSingle();
      if (written.error) throw new DbError(written.error.message, written.error.code, table);
      if (written.data) return written.data as T;
      if (!server.updated_at) throw rejected();
      missedAt = server.updated_at;
    }
    throw new DbError('Запись меняют одновременно, повторим позже', undefined, table);
  } finally {
    // После записи: по событию заметки перечитывают, и свой текст уже должен быть там.
    // Запись не удалась — копия всё равно есть, о ней тоже сообщаем.
    if (keptInBook && !wiped()) {
      window.dispatchEvent(new CustomEvent(FOREIGN_TEXT_EVENT, { detail: { bookId: keptInBook } }));
    }
  }
}
