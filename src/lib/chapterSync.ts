// Отправка правки главы или свободной сцены на сервер — единые правила для
// автосохранения редактора (useChapterAutosave) и фоновой синхронизации outbox (offlineSync).
//
// Скрыто здесь:
// - создание вместо обновления, если сущность ещё ждёт chapter_create / draft_create;
// - оптимистичная блокировка по updated_at для текста главы и свободной сцены;
// - конфликт: серверный текст сначала сохраняется (глава — именованной версией, сцена —
//   отдельной сценой-копией) и попадает в журнал конфликтов, затем записывается наш.
//   Исключение: на сервере наш же текст — тот, что мы загрузили или записали
//   (`knownServerContent`), либо тот, что отправляли, не дождавшись ответа (`sentContent`).
//   Тогда updated_at подвинули правкой метаданных (статус, нумерация, название) или нашей же
//   отправкой: конфликта нет, копия не создаётся, пишем с условием на свежий updated_at;
// - главу или свободную сцену удалили в другом месте, а здесь в ней набрали текст: он сохраняется
//   новой сценой (rescueDeletedScene), а не пропадает;
// - книга стала недоступна (отозвали доступ или удалили): писать некуда, текст остаётся на
//   устройстве (keepLostText) и показывается автору (LostTextNotice);
// - правило «цель исчезла»: ошибка «нет строки / нет родителя» при живой сессии
//   значит, что применять правку некуда (без сессии RLS тоже даёт 0 строк — это не удаление);
// - текст, вытесненный из очереди другой вкладкой (L-36, копии `chapter_copy` / `draft_copy`),
//   уходит в «Версии» главы или сценой-копией; id копии выведен из текста;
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
import {
  createDraftScene,
  getDraftScene,
  isEmptyHtmlContent,
  preserveForeignScene,
  rescueDeletedScene,
  updateDraftScene,
  updateDraftSceneIfUnchanged,
  type DraftScene,
  type DraftScenePatch,
} from './draftScenes';
import { createVersion } from './versions';
import { keepLostText } from './chapterDrafts';
import { containsWhole } from './textContainment';
import { derivedId } from './derivedId';
import { rememberOwnWrite } from './writingPlace';
import { recordOfflineConflict, watchOfflineWipe, type OutboxItem } from './offlineStore';

type ChapterCreatePayload = Extract<OutboxItem, { kind: 'chapter_create' }>['payload'];
type DraftCreatePayload = Extract<OutboxItem, { kind: 'draft_create' }>['payload'];

/** Начало названия версии, в которую уходит чужой текст главы. */
export const FOREIGN_VERSION_PREFIX = 'Из другого окна';

const timeLabel = (d: Date)=> d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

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

/** Книгу больше не видно: отозвали доступ или удалили. */
export async function isBookUnavailable(bookId: string): Promise<boolean> {
  if (!bookId) return false;
  const { data, error } = await supabase.from('books').select('id').eq('id', bookId).maybeSingle();
  if (error) throw error;
  return !data && await hasActiveSession();
}

/** Создание из очереди. null — книга недоступна, повторять бесполезно. */
async function createUnlessBookUnavailable<T>(bookId: string, create: () => Promise<T>): Promise<T | null> {
  try {
    return await create();
  } catch (err) {
    if (await isBookUnavailable(bookId).catch(() => false)) return null;
    throw err;
  }
}

/** Текст на сервере — тот, что мы уже видели или сами отправляли. */
function isOwnText(server: string, known: string | null, sent: string | null): boolean {
  return (known !== null && server === known) || (sent !== null && server === sent);
}

export type ChapterSendResult =
  /** Записано. `conflict` — главу меняли в другом месте, их текст сохранён версией. */
  | { status: 'saved'; meta: ChapterMeta; conflict: boolean }
  /**
   * Писать в главу некуда: её удалили (`rescued` — сцена с набранным здесь текстом, null — нового
   * в нём не было) или книга недоступна (`bookUnavailable`, текст оставлен на устройстве).
   */
  | { status: 'gone'; bookUnavailable: boolean; rescued: DraftScene | null }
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
  /** Текст прошлой отправки без ответа: он мог дойти, и тогда на сервере наш же текст. */
  sentContent?: string | null;
  /** Заголовок главы для журнала конфликтов (вызывается только при конфликте). */
  chapterTitle: () => string;
  isCancelled?: () => boolean;
  /** Сцена, в которую этот редактор уже спас текст удалённой главы: дописанное идёт в неё. */
  rescuedInto?: DraftScene | null;
}

const chapterSends = new Map<string, Promise<ChapterSendResult>>();

/**
 * Одна и та же глава отправляется строго по очереди. Иначе фоновый синк и только что открытый
 * редактор шлют одну правку из outbox разом, и чужой текст сохраняется версией дважды.
 * Свободным сценам это не нужно: id их копии выводится из чужого текста.
 */
export function sendChapterPatch(options: SendChapterPatchOptions): Promise<ChapterSendResult> {
  const { id } = options;
  const previous = chapterSends.get(id);
  const write = async (before?: ChapterSendResult): Promise<ChapterSendResult> => {
    if (options.isCancelled?.()) return { status: 'cancelled' };
    const wiped = watchOfflineWipe();
    const result = await writeChapterPatch(options);
    if (result.status === 'saved' && options.patch.content !== undefined && !wiped()) {
      rememberOwnWrite(options.bookId, id, result.meta.words, result.meta.updated_at);
    }
    // Версию мог сохранить тот, кого ждали (фоновый синк): сообщить о ней должен и редактор.
    return result.status === 'saved' && before?.status === 'saved' && before.conflict
      ? { ...result, conflict: true }
      : result;
  };
  const next = previous ? previous.then(write, () => write()) : write();
  chapterSends.set(id, next);
  const forget = () => {
    if (chapterSends.get(id) === next) chapterSends.delete(id);
  };
  void next.then(forget, forget);
  return next;
}

/** Главы нет или книга недоступна: набранное здесь не должно пропасть. */
async function salvageChapter(
  { id, bookId, userId, knownServerContent = null, rescuedInto }: SendChapterPatchOptions,
  typed: string | undefined,
  title: string,
  bookUnavailable: boolean,
  wiped: () => boolean,
): Promise<ChapterSendResult> {
  const gone = (unavailable: boolean, rescued: DraftScene | null = null): ChapterSendResult =>
    ({ status: 'gone', bookUnavailable: unavailable, rescued });
  // Пусто или ровно то, что уже было на сервере: возвращать удалённое незачем.
  if (typed === undefined || typed === knownServerContent || isEmptyHtmlContent(typed)) return gone(bookUnavailable);
  if (!bookUnavailable && rescuedInto) {
    const result = await sendDraftPatch({
      id: rescuedInto.id,
      bookId,
      userId,
      patch: { content: typed, words: countWords(typed) },
      baseUpdatedAt: rescuedInto.updated_at,
      knownServerContent: rescuedInto.content,
      title: rescuedInto.title,
    });
    if (result.status === 'unsaved') return { status: 'unsaved' };
    const scene = result.status === 'saved' ? result.scene : result.rescued;
    // Без сцены sendDraftPatch уже оставил текст на устройстве.
    return gone(result.status === 'gone' && !!result.bookUnavailable, scene);
  }
  if (!bookUnavailable) {
    if (!userId) throw new Error('Auth user not ready');
    const rescued = await rescueDeletedScene(
      { id, book_id: bookId, title, content: typed, position: 0 }, userId, wiped, 'chapter-elsewhere',
    );
    if (rescued) return gone(false, rescued);
  }
  if (!wiped()) keepLostText({ id, bookId, kind: 'chapter', title, content: typed });
  return gone(true);
}

async function writeChapterPatch(options: SendChapterPatchOptions): Promise<ChapterSendResult> {
  const {
    id,
    bookId,
    userId,
    patch,
    baseUpdatedAt,
    queuedCreate,
    knownServerContent = null,
    sentContent = null,
    chapterTitle,
    isCancelled = () => false,
  } = options;
  const wiped = watchOfflineWipe();
  if (queuedCreate) {
    if (!bookId || !userId) throw new Error('Auth user not ready');
    const row = await createUnlessBookUnavailable(bookId, () =>
      createChapter(bookId, userId, { ...queuedCreate, ...patch, id }));
    if (!row) {
      return salvageChapter(
        options, patch.content ?? queuedCreate.content, patch.title ?? queuedCreate.title ?? chapterTitle(), true, wiped,
      );
    }
    const { content: _c, ...meta } = row;
    return { status: 'saved', meta, conflict: false };
  }

  const guarded = isGuardedPatch(patch);
  const meta = await updateChapterMeta(id, patch, guarded ? baseUpdatedAt : undefined);
  if (isCancelled()) return { status: 'cancelled' };
  if (meta) return { status: 'saved', meta, conflict: false };
  // 0 строк: конфликт (только при условии на updated_at) или удаление. RLS с ролью anon тоже даёт
  // 0 строк, поэтому без сессии это ошибка для повтора, а не повод что-то решать.
  if (!(await hasActiveSession())) throw new Error('Auth session not ready');
  if (isCancelled()) return { status: 'cancelled' };
  const server = await getChapterState(id);
  if (isCancelled()) return { status: 'cancelled' };
  if (!server) {
    return salvageChapter(options, patch.content, patch.title ?? chapterTitle(), await isBookUnavailable(bookId), wiped);
  }
  if (!guarded) return { status: 'unsaved' };

  // На сервере наш же текст: сдвинулся только updated_at. Пишем с условием на новый — если за
  // это время успели записать чужой текст, 0 строк и повтор разберёт.
  if (isOwnText(server.content, knownServerContent, sentContent)) {
    const rebased = await updateChapterMeta(id, patch, server.updated_at);
    return rebased ? { status: 'saved', meta: rebased, conflict: false } : { status: 'unsaved' };
  }

  const foreign = Boolean(userId && server.content && server.content !== patch.content);
  if (userId && foreign) {
    const versionLabel = `${FOREIGN_VERSION_PREFIX} · ${timeLabel(new Date())}`;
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
  // Условие и здесь: пока писалась копия, мог записать кто-то третий. Тогда 0 строк, и повтор
  // сохранит уже его текст.
  const forced = await updateChapterMeta(id, patch, server.updated_at);
  return forced ? { status: 'saved', meta: forced, conflict: foreign } : { status: 'unsaved' };
}

/**
 * Текст главы, вытесненный из очереди другой вкладкой, — в «Версии». Главы уже нет — как набранное
 * в удалённой: свободной сценой или, без книги, на устройстве. Ошибка значит «повторить позже».
 */
export async function saveDisplacedChapter({ id, bookId, userId, content, queuedAt, chapterTitle }: {
  id: string;
  bookId: string;
  userId: string;
  content: string;
  queuedAt: number;
  chapterTitle: string;
}): Promise<void> {
  const wiped = watchOfflineWipe();
  const versionLabel = `${FOREIGN_VERSION_PREFIX} · ${timeLabel(new Date(queuedAt))}`;
  // id выведен из главы и текста: повтор отправки и вторая вкладка получат 23505, а не дубль.
  const versionId = await derivedId(`version:${id}:${content}`);
  try {
    await createVersion(id, userId, content, countWords(content), 'manual', versionLabel, versionId);
  } catch (err) {
    // Уже записана прошлой попыткой: дальше — только журнал.
    if (errorCode(err) !== '23505') {
      if (!(await hasActiveSession()) || await getChapterState(id)) throw err;
      const salvaged = await salvageChapter(
        { id, bookId, userId, patch: {}, baseUpdatedAt: null, chapterTitle: () => chapterTitle },
        content, chapterTitle, await isBookUnavailable(bookId), wiped,
      );
      if (salvaged.status === 'unsaved') throw err;
      return;
    }
  }
  if (!wiped()) await recordOfflineConflict({ bookId, chapterId: id, chapterTitle, versionLabel, createdAt: Date.now() });
}

/** То же для свободной сцены: таблицы версий у них нет, поэтому отдельной сценой. */
export async function saveDisplacedScene({ id, bookId, userId, content, title, position }: {
  id: string;
  bookId: string;
  userId: string;
  content: string;
  title: string;
  position: number;
}): Promise<void> {
  const wiped = watchOfflineWipe();
  try {
    // Вместо updated_at — сам текст: из него выводится id копии.
    await preserveForeignScene({ id, book_id: bookId, title, content, position, updated_at: `copy:${content}` }, userId, wiped);
  } catch (err) {
    if (!(await isBookUnavailable(bookId).catch(() => false))) throw err;
    if (!wiped()) keepLostText({ id, bookId, kind: 'scene', title, content });
  }
}

export type DraftSendResult =
  /** Записано. `copy` — сцену меняли в другом месте, их текст сохранён этой копией. */
  | { status: 'saved'; scene: DraftScene; copy: DraftScene | null }
  /**
   * Сцены на сервере больше нет (для правки без текста — ошибка PGRST116). `rescued` — сцена,
   * в которую сохранён набранный здесь текст; null — нового в нём не было или книга недоступна
   * (`bookUnavailable`, текст оставлен на устройстве).
   */
  | { status: 'gone'; rescued: DraftScene | null; bookUnavailable?: boolean }
  /** Сцену успели изменить, пока разбирали конфликт — повторить. */
  | { status: 'unsaved' };

export interface SendDraftPatchOptions {
  id: string;
  bookId: string;
  userId: string | undefined;
  patch: DraftScenePatch;
  /** updated_at, от которого начата правка; null — неизвестен, решает сравнение текстов. */
  baseUpdatedAt?: string | null;
  knownServerContent?: string | null;
  sentContent?: string | null;
  /** Payload ещё не отправленного draft_create: тогда сцена создаётся с патчем поверх. */
  queuedCreate?: DraftCreatePayload | null;
  /** Название на случай, если сцены на сервере уже нет. */
  title?: string;
  /** Сцену удалили, пока шёл запрос: не спасать и не копировать текст в новую сцену. */
  isCancelled?: () => boolean;
}

export async function sendDraftPatch({
  id,
  bookId,
  userId,
  patch,
  baseUpdatedAt = null,
  knownServerContent = null,
  sentContent = null,
  queuedCreate,
  title,
  isCancelled = () => false,
}: SendDraftPatchOptions): Promise<DraftSendResult> {
  const saved = (scene: DraftScene, copy: DraftScene | null = null): DraftSendResult =>
    ({ status: 'saved', scene, copy });
  const wiped = watchOfflineWipe();
  // Книга недоступна: писать некуда, текст остаётся на устройстве.
  const lose = (text: string | undefined, name: string): DraftSendResult => {
    if (text !== undefined && !isEmptyHtmlContent(text) && !wiped()) {
      keepLostText({ id, bookId, kind: 'scene', title: name, content: text });
    }
    return { status: 'gone', rescued: null, bookUnavailable: true };
  };

  if (queuedCreate) {
    if (!bookId || !userId) throw new Error('Auth user not ready');
    const created = await createUnlessBookUnavailable(bookId, () =>
      createDraftScene(bookId, userId, { ...queuedCreate, ...patch, id }));
    return created
      ? saved(created)
      : lose(patch.content ?? queuedCreate.content, patch.title ?? queuedCreate.title ?? title ?? '');
  }
  // Как и у глав, блокировка нужна только тексту.
  if (patch.content === undefined) return saved(await updateDraftScene(id, patch));

  if (baseUpdatedAt) {
    const scene = await updateDraftSceneIfUnchanged(id, patch, baseUpdatedAt);
    if (scene) return saved(scene);
  }
  if (!(await hasActiveSession())) throw new Error('Auth session not ready');
  const server = await getDraftScene(id);
  if (!server) {
    const typed = patch.content;
    // Пусто, ровно то, что уже было на сервере, или автор сам удалил сцену: возвращать незачем.
    if (isCancelled() || typed === knownServerContent || isEmptyHtmlContent(typed)) {
      return { status: 'gone', rescued: null };
    }
    const name = patch.title ?? title ?? '';
    if (await isBookUnavailable(bookId)) return lose(typed, name);
    if (!userId) throw new Error('Auth user not ready');
    const rescued = await rescueDeletedScene(
      { id, book_id: bookId, title: name, content: typed, position: patch.position ?? 0 },
      userId,
      wiped,
    );
    return rescued ? { status: 'gone', rescued } : lose(typed, name);
  }

  if (isCancelled()) return { status: 'gone', rescued: null };
  let copy: DraftScene | null = null;
  // Без точки отсчёта (очередь старой версии) судить не по чему, но если в нашем тексте есть
  // весь серверный, перезапись ничего не теряет.
  const nothingToLose = knownServerContent === null && containsWhole(patch.content, server.content);
  if (server.content && !nothingToLose && server.content !== patch.content
    && !isOwnText(server.content, knownServerContent, sentContent)) {
    if (!userId) throw new Error('Auth user not ready');
    copy = await preserveForeignScene(server, userId, wiped);
  }
  const scene = await updateDraftSceneIfUnchanged(id, patch, server.updated_at);
  return scene ? saved(scene, copy) : { status: 'unsaved' };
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

export function buildDraftPatchRequest(
  id: string,
  patch: DraftScenePatch,
  baseUpdatedAt: string | null,
  token: string,
): KeepaliveRequest {
  const base = patch.content !== undefined ? baseUpdatedAt : null;
  const filter = base ? `&updated_at=eq.${encodeURIComponent(base)}` : '';
  return keepalivePatch(`/rest/v1/draft_scenes?id=eq.${id}${filter}`, JSON.stringify(patch), token);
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
  drafts: { id: string; patch: DraftScenePatch; baseUpdatedAt?: string | null }[];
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
  for (const { id, patch, baseUpdatedAt = null } of drafts) {
    const req = buildDraftPatchRequest(id, patch, baseUpdatedAt, token);
    const size = String(req.init.body).length * 2;
    if (size > left) continue;
    left -= size;
    fire(req);
  }
  return sent;
}
