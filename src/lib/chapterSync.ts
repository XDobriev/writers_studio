// Отправка правки главы или свободной сцены на сервер — единые правила для
// автосохранения редактора (useChapterAutosave) и фоновой синхронизации outbox (offlineSync).
//
// Скрыто здесь:
// - создание вместо обновления, если сущность ещё ждёт chapter_create / draft_create;
// - оптимистичная блокировка по updated_at для текста главы;
// - конфликт: серверный текст сохраняется именованной версией и попадает в журнал
//   конфликтов, затем записывается наш текст без условия. Исключение: на сервере ровно тот
//   текст, который мы сами загрузили или записали (`knownServerContent`) — значит, updated_at
//   подвинули правкой метаданных (статус, нумерация, название из другого окна), текста никто
//   не менял: конфликта нет, версия не создаётся, пишем с условием на свежий updated_at;
// - правило «цель исчезла»: ошибка «нет строки / нет родителя» при живой сессии
//   значит, что применять правку некуда (без сессии RLS тоже даёт 0 строк — это не удаление);
// - то же правило блокировки для keepalive-отправки при закрытии вкладки.

import { supabase } from './supabase';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';
import {
  countWords,
  createChapter,
  getChapterState,
  updateChapterMeta,
  type ChapterMeta,
  type ChapterPatch,
} from './chapters';
import { createDraftScene, updateDraftScene, type DraftScene, type DraftScenePatch } from './draftScenes';
import { createVersion } from './versions';
import { recordOfflineConflict, type OutboxItem } from './offlineStore';

type ChapterCreatePayload = Extract<OutboxItem, { kind: 'chapter_create' }>['payload'];
type DraftCreatePayload = Extract<OutboxItem, { kind: 'draft_create' }>['payload'];

const timeLabel = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

async function hasActiveSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session?.access_token);
}

export function errorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/** Ошибка с кодом `code` при действующей сессии: цель правки исчезла на сервере. */
export async function isGoneOnServer(err: unknown, code: '23503' | 'PGRST116'): Promise<boolean> {
  return errorCode(err) === code && await hasActiveSession();
}

export type ChapterSendResult =
  /** Записано. `conflict` — главу меняли в другом месте, их текст сохранён версией. */
  | { status: 'saved'; meta: ChapterMeta; conflict: boolean }
  /** Главы на сервере больше нет: писать некуда. */
  | { status: 'gone' }
  /** Вызывающий отменил отправку, пока ждал ответа. */
  | { status: 'cancelled' }
  /** Сервер не вернул строку без признаков конфликта — повторить позже. */
  | { status: 'unsaved' };

/** Блокировка по updated_at нужна только правке текста: метаданные пишутся без условия. */
export function isGuardedPatch(patch: ChapterPatch): boolean {
  return patch.content !== undefined;
}

export interface SendChapterPatchOptions {
  id: string;
  bookId: string;
  userId: string | undefined;
  patch: ChapterPatch;
  /** updated_at, от которого начата правка; null — без блокировки. */
  baseUpdatedAt: string | null;
  /** Payload ещё не отправленного chapter_create: тогда глава создаётся с патчем поверх. */
  queuedCreate?: ChapterCreatePayload | null;
  /**
   * Текст, который, по нашим сведениям, сейчас лежит на сервере (загруженный или записанный
   * нами последним). Нужен, чтобы отличить правку чужого текста от сдвига updated_at
   * правкой метаданных. Не задан — любой промах по updated_at считается конфликтом.
   */
  knownServerContent?: string | null;
  /** Заголовок главы для журнала конфликтов (вызывается только при конфликте). */
  chapterTitle: () => string;
  isCancelled?: () => boolean;
}

export async function sendChapterPatch({
  id,
  bookId,
  userId,
  patch,
  baseUpdatedAt,
  queuedCreate,
  knownServerContent = null,
  chapterTitle,
  isCancelled = () => false,
}: SendChapterPatchOptions): Promise<ChapterSendResult> {
  if (queuedCreate) {
    if (!bookId || !userId) throw new Error('Auth user not ready');
    const { content: _c, ...meta } = await createChapter(bookId, userId, { ...queuedCreate, ...patch, id });
    return { status: 'saved', meta, conflict: false };
  }

  const guarded = isGuardedPatch(patch);
  const meta = await updateChapterMeta(id, patch, guarded ? baseUpdatedAt : undefined);
  if (isCancelled()) return { status: 'cancelled' };
  if (meta) return { status: 'saved', meta, conflict: false };
  if (!guarded) return { status: 'unsaved' };

  // 0 строк при условии на updated_at: конфликт или удаление. RLS с ролью anon тоже даёт
  // 0 строк, поэтому без сессии это ошибка для повтора, а не повод что-то решать.
  if (!(await hasActiveSession())) throw new Error('Auth session not ready');
  if (isCancelled()) return { status: 'cancelled' };
  const server = await getChapterState(id);
  if (isCancelled()) return { status: 'cancelled' };
  if (!server) return { status: 'gone' };

  // Текст на сервере тот же, что мы знали: сдвинулись только метаданные. Пишем с условием на
  // новый updated_at — если за это время успели записать чужой текст, 0 строк и повтор разберёт.
  if (knownServerContent !== null && server.content === knownServerContent) {
    const rebased = await updateChapterMeta(id, patch, server.updated_at);
    return rebased ? { status: 'saved', meta: rebased, conflict: false } : { status: 'unsaved' };
  }

  if (userId && server.content && server.content !== patch.content) {
    const versionLabel = `Из другого окна · ${timeLabel(new Date())}`;
    await createVersion(id, userId, server.content, countWords(server.content), 'manual', versionLabel);
    if (isCancelled()) return { status: 'cancelled' };
    if (bookId) {
      await recordOfflineConflict({
        bookId,
        chapterId: id,
        chapterTitle: chapterTitle(),
        versionLabel,
        createdAt: Date.now(),
      });
    }
  }
  const forced = await updateChapterMeta(id, patch);
  return forced ? { status: 'saved', meta: forced, conflict: true } : { status: 'unsaved' };
}

export interface SendDraftPatchOptions {
  id: string;
  bookId: string;
  userId: string | undefined;
  patch: DraftScenePatch;
  /** Payload ещё не отправленного draft_create: тогда сцена создаётся с патчем поверх. */
  queuedCreate?: DraftCreatePayload | null;
}

export async function sendDraftPatch({
  id,
  bookId,
  userId,
  patch,
  queuedCreate,
}: SendDraftPatchOptions): Promise<DraftScene> {
  if (queuedCreate) {
    if (!bookId || !userId) throw new Error('Auth user not ready');
    return createDraftScene(bookId, userId, { ...queuedCreate, ...patch, id });
  }
  return updateDraftScene(id, patch);
}

// ── keepalive при закрытии вкладки ──────────────────────────────────────────
// Обычный запрос при уходе со страницы обрывается, keepalive — нет. Правила те же, что у
// sendChapterPatch (блокировка по updated_at), но одним PATCH без разбора конфликта:
// при расхождении сервер вернёт 0 строк, а текст остаётся в локальном черновике.

/** Суммарный лимит тел keepalive-запросов в браузере — 64 КиБ. */
export const KEEPALIVE_BUDGET = 60_000;

export interface KeepaliveRequest {
  url: string;
  init: RequestInit;
}

function keepalivePatch(url: string, body: string, token: string): KeepaliveRequest {
  return {
    url: `${SUPABASE_URL}${url}`,
    init: {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        Prefer: 'return=minimal',
      },
      body,
      keepalive: true,
    },
  };
}

export function buildChapterPatchRequest(
  id: string,
  patch: ChapterPatch,
  baseUpdatedAt: string | null,
  token: string,
): KeepaliveRequest {
  const base = isGuardedPatch(patch) ? baseUpdatedAt : null;
  const filter = base ? `&updated_at=eq.${encodeURIComponent(base)}` : '';
  return keepalivePatch(`/rest/v1/chapters?id=eq.${id}${filter}`, JSON.stringify(patch), token);
}

export function buildDraftPatchRequest(id: string, patch: DraftScenePatch, token: string): KeepaliveRequest {
  return keepalivePatch(`/rest/v1/draft_scenes?id=eq.${id}`, JSON.stringify(patch), token);
}

export interface KeepaliveChapter {
  id: string;
  patch: ChapterPatch;
  /** updated_at, от которого начата правка (учитывается только для правки текста). */
  baseUpdatedAt: string | null;
  /** Глава ещё ждёт chapter_create: PATCH не найдёт строку, создаст её очередь. */
  queuedCreate?: boolean;
}

/**
 * Отправляет несохранённые патчи keepalive-запросами в пределах `budget` (байты тел × 2).
 * Слишком большое тело пропускается без списания бюджета. Возвращает число отправленных.
 */
export function sendKeepalivePatches({
  token,
  chapters,
  drafts,
  budget = KEEPALIVE_BUDGET,
}: {
  token: string;
  chapters: KeepaliveChapter[];
  drafts: { id: string; patch: DraftScenePatch }[];
  budget?: number;
}): number {
  let left = budget;
  let sent = 0;
  const fire = (req: KeepaliveRequest) => {
    sent += 1;
    void fetch(req.url, req.init).catch(() => {});
  };
  for (const { id, patch, baseUpdatedAt, queuedCreate } of chapters) {
    if (queuedCreate) continue;
    const req = buildChapterPatchRequest(id, patch, baseUpdatedAt, token);
    const size = String(req.init.body).length * 2;
    if (size > left) continue;
    left -= size;
    fire(req);
  }
  for (const { id, patch } of drafts) {
    const req = buildDraftPatchRequest(id, patch, token);
    const size = String(req.init.body).length * 2;
    if (size > left) continue;
    left -= size;
    fire(req);
  }
  return sent;
}
