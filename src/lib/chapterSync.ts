// Отправка правки главы или свободной сцены на сервер — единые правила для
// автосохранения редактора (useChapterAutosave) и фоновой синхронизации outbox (offlineSync).
//
// Скрыто здесь:
// - создание вместо обновления, если сущность ещё ждёт chapter_create / draft_create;
// - оптимистичная блокировка по updated_at для текста главы;
// - конфликт: серверный текст сохраняется именованной версией и попадает в журнал
//   конфликтов, затем записывается наш текст без условия;
// - правило «цель исчезла»: ошибка «нет строки / нет родителя» при живой сессии
//   значит, что применять правку некуда (без сессии RLS тоже даёт 0 строк — это не удаление).

import { supabase } from './supabase';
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

export async function hasActiveSession(): Promise<boolean> {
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

export interface SendChapterPatchOptions {
  id: string;
  bookId: string;
  userId: string | undefined;
  patch: ChapterPatch;
  /** updated_at, от которого начата правка; null — без блокировки. */
  baseUpdatedAt: string | null;
  /** Payload ещё не отправленного chapter_create: тогда глава создаётся с патчем поверх. */
  queuedCreate?: ChapterCreatePayload | null;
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
  chapterTitle,
  isCancelled = () => false,
}: SendChapterPatchOptions): Promise<ChapterSendResult> {
  if (queuedCreate) {
    if (!bookId || !userId) throw new Error('Auth user not ready');
    const { content: _c, ...meta } = await createChapter(bookId, userId, { ...queuedCreate, ...patch, id });
    return { status: 'saved', meta, conflict: false };
  }

  const guarded = patch.content !== undefined;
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
