import { createRepository } from './repository';
import type { Tables } from './database.types';
import {
  countWords,
  forgetDeletedChapter,
  getChapterContent,
  updateChapterMeta,
  withShownTitles,
  type Chapter,
  type ChapterMeta,
  type ChapterPatch,
} from './chapters';
import {
  formatChapterTitle,
  getChaptersNeedingRenumber,
  parseChapterTitle,
} from './chapterNumbering';
import {
  dismissOfflineConflictByChapter,
  recordOfflineConflict,
  removeOutboxItem,
  watchOfflineWipe,
} from './offlineStore';
import { offlineDrafts } from './offlineEntities';
import { supabase } from './supabase';
import { containsWhole } from './textContainment';
import { derivedId } from './derivedId';
import { announceChapterSaved } from './chapterSignal';
import { newClientUuid } from './uuid';
import { isNetworkFailure } from './useOnlineStatus';

export type DraftScene = Tables<'draft_scenes'>;
export type DraftScenePatch = Partial<Pick<DraftScene, 'title' | 'content' | 'words' | 'position'>>;

export type DraftConvertPlacement =
  | { mode: 'start' }
  | { mode: 'end' }
  | { mode: 'after'; afterChapterId: string };

export type DraftInsertPosition = 'start' | 'end';

export interface DraftSceneActions {
  /** Есть, пока список сцен не пришёл: «(0)» и «сцен нет» говорить рано. */
  load?: { failed: boolean; retrying: boolean; retry: () => void };
  onSelectDraft?: (id: string) => void;
  onCreateDraft?: () => void;
  onDeleteDraft?: (id: string) => void;
  onConvertDraftToChapter?: (sceneId: string, placement: DraftConvertPlacement) => Promise<void> | void;
  onInsertDraftIntoChapter?: (sceneId: string, chapterId: string, position: DraftInsertPosition) => Promise<void> | void;
}

const repo = createRepository<DraftScene>(
  'draft_scenes',
  { title: 'Без названия', content: '', words: 0, position: 0 },
  [{ column: 'position', ascending: true }, { column: 'created_at', ascending: true }],
);

export function listDraftScenes(bookId: string): Promise<DraftScene[]> {
  return repo.list(bookId);
}

export async function createDraftScene(
  bookId: string,
  userId: string,
  patch: DraftScenePatch & { id?: string } = {},
): Promise<DraftScene> {
  const content = patch.content ?? '';
  const words = patch.words ?? countWords(content);
  const wiped = watchOfflineWipe();
  try {
    return await repo.create(bookId, userId, {
      ...patch,
      title: patch.title ?? 'Без названия',
      content,
      words,
      position: patch.position ?? 0,
    });
  } catch (err) {
    // Идемпотентность при повторной отправке офлайн-создания с client-side UUID.
    if (patch.id && (err as { code?: string })?.code === '23505') {
      const existing = await getDraftScene(patch.id);
      // Как у главы (createChapter): строку могла вставить соседняя вкладка.
      if (existing?.content && !containsWhole(content, existing.content)) {
        await preserveForeignScene(existing, userId, wiped);
      }
      const { id: _id, ...rest } = patch;
      if (!existing) return updateDraftScene(patch.id, { ...rest, content, words });
      // Пишем только поверх той строки, которую проверили; иначе повтор разберёт новый текст.
      const written = await updateDraftSceneIfUnchanged(patch.id, { ...rest, content, words }, existing.updated_at);
      if (!written) throw new Error('Сцена изменилась во время сохранения');
      return written;
    }
    throw err;
  }
}

function withWords(patch: DraftScenePatch): DraftScenePatch {
  return patch.content !== undefined && patch.words === undefined
    ? { ...patch, words: countWords(patch.content) }
    : patch;
}

export function updateDraftScene(id: string, patch: DraftScenePatch): Promise<DraftScene> {
  return repo.update(id, withWords(patch));
}

/** Запись с оптимистичной блокировкой: null — сцена изменилась (или удалена) после `expectedUpdatedAt`. */
export async function updateDraftSceneIfUnchanged(
  id: string,
  patch: DraftScenePatch,
  expectedUpdatedAt: string,
): Promise<DraftScene | null> {
  const { data, error } = await supabase
    .from('draft_scenes')
    .update(withWords(patch))
    .eq('id', id)
    .eq('updated_at', expectedUpdatedAt)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getDraftScene(id: string): Promise<DraftScene | null> {
  const { data, error } = await supabase.from('draft_scenes').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Сцена, чей текст спасают: сама строка сервера или то, что осталось от удалённой. */
type SceneSource = Pick<DraftScene, 'id' | 'book_id' | 'title' | 'content' | 'position'>;

const sceneName = (source: SceneSource) => source.title || 'Без названия';
const copyPrefix = (source: SceneSource, mark: string) => `${sceneName(source).slice(0, 150)} (${mark}`;

async function createCopy(id: string, source: SceneSource, title: string, userId: string): Promise<DraftScene> {
  try {
    return await repo.create(source.book_id, userId, {
      id,
      title,
      content: source.content,
      words: countWords(source.content),
      position: source.position,
    });
  } catch (err) {
    const existing = (err as { code?: string })?.code === '23505' ? await getDraftScene(id) : null;
    if (!existing) throw err;
    return existing;
  }
}

// Пока двое пишут по очереди, чужой текст растёт: дополняем прежнюю копию. Только когда новый
// текст содержит её целиком — иначе замена что-то потеряла бы.
async function growCopy(source: SceneSource, prefix: string): Promise<DraftScene | null> {
  const scenes = await listDraftScenes(source.book_id);
  const older = scenes.find((s) => s.id !== source.id && s.title.startsWith(prefix)
    && s.content && containsWhole(source.content, s.content));
  if (!older) return null;
  if (older.content === source.content) return older;
  return updateDraftSceneIfUnchanged(older.id, { content: source.content }, older.updated_at);
}

export const FOREIGN_MARK = 'копия из другого окна';
const GONE_MARK = 'спасённый текст';

async function keepForeignText(
  source: SceneSource & Pick<DraftScene, 'updated_at'>,
  userId: string,
  mark = FOREIGN_MARK,
): Promise<DraftScene> {
  const prefix = copyPrefix(source, mark);
  const grown = await growCopy(source, prefix);
  if (grown) return grown;
  const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return createCopy(await derivedId(`${source.id}:${source.updated_at}`), source, `${prefix}, ${time})`, userId);
}

/**
 * Перед перезаписью чужого текста сохраняет его отдельной свободной сценой (видна на любом
 * тарифе) и заносит в журнал конфликтов книги. Ошибка пробрасывается: без копии писать нельзя.
 */
export async function preserveForeignScene(
  source: SceneSource & Pick<DraftScene, 'updated_at'>,
  userId: string,
  // Вышли из аккаунта, пока шла копия: на сервере она нужна, а журнал на устройстве — уже нет.
  wiped = watchOfflineWipe(),
): Promise<DraftScene> {
  const copy = await keepForeignText(source, userId);
  if (!wiped()) await recordOfflineConflict({
    bookId: source.book_id,
    kind: 'draft',
    chapterId: source.id,
    chapterTitle: sceneName(source),
    versionLabel: copy.title,
    createdAt: Date.now(),
  });
  return copy;
}

/**
 * Сцену или главу удалили в другом месте, а здесь в ней набрали текст: он сохраняется новой
 * сценой. null — спасать некуда (удалена вся книга).
 */
export async function rescueDeletedScene(
  source: SceneSource,
  userId: string,
  wiped = watchOfflineWipe(),
  deleted: 'elsewhere' | 'chapter-elsewhere' = 'elsewhere',
): Promise<DraftScene | null> {
  const title = `${copyPrefix(source, GONE_MARK)})`;
  let copy: DraftScene;
  try {
    const grown = await growCopy(source, title);
    copy = grown ?? await createCopy(await derivedId(`gone:${source.id}`), source, title, userId);
    // Id занят прежним спасённым текстом, который в новом не содержится: кладём рядом.
    if (copy.content !== source.content) {
      copy = await createCopy(await derivedId(`gone:${source.id}:${source.content}`), source, title, userId);
    }
  } catch (err) {
    if ((err as { code?: string })?.code === '23503') return null;
    throw err;
  }
  if (!wiped()) await recordOfflineConflict({
    bookId: source.book_id,
    kind: 'draft',
    deleted,
    chapterId: copy.id,
    chapterTitle: sceneName(source),
    versionLabel: copy.title,
    createdAt: Date.now(),
  });
  return copy;
}

/**
 * Сцена для переноса в рукопись. Берётся с сервера: на экране может быть устаревший текст,
 * а после переноса сцена удаляется.
 */
export async function readSceneForMove(scene: DraftScene): Promise<DraftScene> {
  // Полная проверка очереди: сразу после перезагрузки синхронный индекс ещё может быть пуст.
  if (await offlineDrafts.isQueued(scene.id)) {
    throw new Error('Сцена ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
  }
  const fresh = await getDraftScene(scene.id);
  if (!fresh) throw new Error(SCENE_GONE);
  return fresh;
}

// Перенести её могло и это окно: ответ сервера потерялся, а повтор сцены уже не нашёл.
const SCENE_GONE = 'Этой сцены уже нет в черновиках: её перенесли в книгу или удалили.';
const REPLY_LOST = 'Связь прерывалась, но сцены в черновиках уже нет: скорее всего, она уже в книге. Проверьте, на месте ли её текст.';

/** Ответ потерялся, а связь уже вернулась: сцены нет — «повторите» только напугало бы автора. */
async function movedDespite(error: unknown, sceneId: string): Promise<boolean> {
  if (!isNetworkFailure(error)) return false;
  return getDraftScene(sceneId).then((scene) => scene === null, () => false);
}

/**
 * Перенос сцены в рукопись. `send` записывает главу и удаляет сцену одной транзакцией (B-75), поэтому
 * повтор после сбоя ничего не дублирует. `null` от сервера — сцену дописали после чтения: берём свежий текст.
 */
async function moveScene(
  scene: DraftScene,
  send: (fresh: DraftScene) => PromiseLike<{ data: Chapter | null; error: unknown }>,
): Promise<Chapter> {
  let fresh = scene;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await send(fresh);
    if (error) throw (await movedDespite(error, scene.id)) ? new Error(REPLY_LOST) : error;
    if (data) {
      void removeOutboxItem(offlineDrafts.key(scene.id));
      void dismissOfflineConflictByChapter(scene.id);
      return data;
    }
    const now = await getDraftScene(scene.id);
    if (!now) throw new Error(SCENE_GONE);
    fresh = now;
  }
  throw new Error('Сцену меняют прямо сейчас. Повторите перенос чуть позже.');
}

/** Что удаляющий видел на экране: текст сервера, не входящий сюда, удалять без копии нельзя. */
export interface DeleteGuard {
  seen: string[];
  userId: string;
  /** Невиденный текст сохранён этой копией. */
  onKept?: (copy: DraftScene) => void;
  /** Пометка в названии копии; не задана — «копия из другого окна». */
  mark?: string;
}

// Копия и удаление не одно действие: удаляем только ту версию, что проверили.
async function deleteAfterKeeping(id: string, { seen, userId, onKept, mark }: DeleteGuard): Promise<void> {
  const wiped = watchOfflineWipe();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const server = await getDraftScene(id);
    if (!server) return;
    if (server.content && !seen.some((text) => containsWhole(text, server.content))) {
      const copy = await keepForeignText(server, userId, mark);
      if (!wiped()) await recordOfflineConflict({
        bookId: server.book_id,
        kind: 'draft',
        deleted: 'here',
        chapterId: copy.id,
        chapterTitle: sceneName(server),
        versionLabel: copy.title,
        createdAt: Date.now(),
      });
      onKept?.(copy);
    }
    const { data, error } = await supabase
      .from('draft_scenes')
      .delete()
      .eq('id', id)
      .eq('updated_at', server.updated_at)
      .select('id');
    if (error) throw error;
    if (data.length > 0) return;
  }
  throw new Error('Сцену меняют прямо сейчас. Повторите удаление чуть позже.');
}

/**
 * Удаление главы. Серверную строку триггер БД кладёт в корзину, поэтому свободной сценой
 * сохраняется только расхождение: главу здесь видели (`seen`, как у DeleteGuard), а на сервере
 * текст уже другой — удаляющий о нём не знает и в корзину за ним не пойдёт.
 */
export async function deleteChapterKeeping(
  id: string,
  { seen, onKept, unsent, onWritten }: Pick<DeleteGuard, 'seen' | 'onKept'> & {
    /** Правка из очереди: дописывается в главу перед удалением, чтобы корзина получила её. */
    unsent?: { patch: ChapterPatch; baseUpdatedAt: string | null };
    /** `unsent` записана в главу. Ждать до удаления: его ответ может потеряться. */
    onWritten?: () => Promise<void>;
  },
): Promise<boolean> {
  const wiped = watchOfflineWipe();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: server, error } = await supabase
      .from('chapters')
      .select('id, book_id, title, content, position, updated_at')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!server) {
      // Неотправленное лежит только в записи очереди, а спасать его вызывающий будет после:
      // стёртая сейчас запись при обрыве связи унесла бы текст. Её уберёт удачная отправка.
      if (unsent) void dismissOfflineConflictByChapter(id);
      else forgetDeletedChapter(id);
      return false;
    }
    // Тот же updated_at, что в начале правки: на сервере то, от чего писали.
    const diverged = server.updated_at !== unsent?.baseUpdatedAt
      && seen.length > 0 && !seen.some((text) => containsWhole(text, server.content));
    if (diverged && !isEmptyHtmlContent(server.content)) {
      // Автор копии — тот, кто удаляет: у соавтора это не владелец книги.
      const userId = (await supabase.auth.getSession()).data.session?.user.id;
      if (!userId) throw new Error('Auth user not ready');
      const copy = await keepForeignText(server, userId, 'из удалённой главы');
      if (!wiped()) await recordOfflineConflict({
        bookId: server.book_id,
        kind: 'draft',
        deleted: 'chapter',
        chapterId: copy.id,
        chapterTitle: sceneName(server),
        versionLabel: copy.title,
        createdAt: Date.now(),
      });
      onKept?.(copy);
    }
    let checked: string = server.updated_at;
    if (unsent) {
      const written = await updateChapterMeta(id, unsent.patch, checked);
      if (!written) continue;
      checked = written.updated_at;
      await onWritten?.();
    }
    const removed = await supabase
      .from('chapters')
      .delete()
      .eq('id', id)
      .eq('updated_at', checked)
      .select('id');
    if (removed.error) throw removed.error;
    if (removed.data.length > 0) {
      forgetDeletedChapter(id);
      return true;
    }
  }
  throw new Error('Главу меняют прямо сейчас. Повторите удаление чуть позже.');
}

/** `guard` не задан — удалять как есть. */
export async function deleteDraftScene(id: string, guard?: DeleteGuard): Promise<void> {
  if (guard) await deleteAfterKeeping(id, guard);
  else await repo.delete(id);
  void removeOutboxItem(offlineDrafts.key(id));
  void dismissOfflineConflictByChapter(id);
}

export function isEmptyHtmlContent(html: string): boolean {
  if (!html) return true;
  return html.replace(/<(p|div|br)\s*\/?>|<\/(p|div)>/gi, '').trim() === ''
    && countWords(html) === 0;
}

/**
 * Склеивает HTML существующей главы и черновика сцены (в начало или в конец)
 * без потери форматирования и без лишних пустых абзацев.
 */
export function mergeSceneIntoChapterContent(
  chapterHtml: string,
  sceneHtml: string,
  position: DraftInsertPosition,
): string {
  const chapterEmpty = isEmptyHtmlContent(chapterHtml);
  const sceneEmpty = isEmptyHtmlContent(sceneHtml);

  if (sceneEmpty && chapterEmpty) return '';
  if (sceneEmpty) return chapterHtml;
  if (chapterEmpty) return sceneHtml;

  const first = position === 'start' ? sceneHtml.trim() : chapterHtml.trim();
  const second = position === 'start' ? chapterHtml.trim() : sceneHtml.trim();

  const hasBlockBoundary = /<\/[a-z0-9]+>\s*$/i.test(first) || /^\s*<[a-z0-9]/i.test(second);
  return hasBlockBoundary ? `${first}${second}` : `${first}\n\n${second}`;
}

/**
 * Вычисляет целевой индекс вставки новой главы в массив глав книги.
 */
export function resolveConvertPosition(
  chapters: readonly Pick<ChapterMeta, 'id'>[],
  placement: DraftConvertPlacement,
): number {
  if (placement.mode === 'start') return 0;
  if (placement.mode === 'end') return chapters.length;
  const idx = chapters.findIndex((c) => c.id === placement.afterChapterId);
  return idx === -1 ? chapters.length : idx + 1;
}

/**
 * Вставляет метаданные созданной главы в нужную позицию и возвращает
 * перенумерованный список глав и патчи позиций для изменившихся строк.
 */
export function buildChaptersAfterInsert(
  chapters: readonly ChapterMeta[],
  createdMeta: ChapterMeta,
  insertIndex: number,
): {
  nextChapters: ChapterMeta[];
  reorderUpdates: Array<{ id: string; position: number }>;
} {
  const clamped = Math.max(0, Math.min(insertIndex, chapters.length));
  const combined = [
    ...chapters.slice(0, clamped),
    createdMeta,
    ...chapters.slice(clamped),
  ];
  const nextChapters = combined.map((c, i) => ({ ...c, position: i }));
  const reorderUpdates = nextChapters
    .filter((_, i) => combined[i].position !== i)
    .map((c) => ({ id: c.id, position: c.position }));

  return { nextChapters, reorderUpdates };
}

const DEFAULT_SCENE_TITLE_RE =
  /^(?:сцена|scene|черновик|draft|глава|chapter)(?:\s*(?:№|#|[-–—:])?\s*\(?\d+\)?)?\.?$/iu;

/**
 * Проверяет, является ли заголовок сцены дефолтным/техническим
 * («Сцена 1», «Сцена № 1», «Сцена», «Черновик», «Draft 2», «Глава 1», пустой заголовок, «Без названия»).
 */
export function isDefaultDraftSceneTitle(title: string | null | undefined): boolean {
  if (!title) return true;
  const trimmed = title.trim();
  if (!trimmed || /^(?:без\s+названия|untitled)$/iu.test(trimmed)) return true;
  return DEFAULT_SCENE_TITLE_RE.test(trimmed);
}

/**
 * Вычисляет заголовок создаваемой главы при конвертации черновика сцены.
 * Если у сцены дефолтное название («Сцена 1», «Сцена», пустое и т.п.),
 * ей присваивается регулярный заголовок «Глава N» в соответствии с позицией вставки.
 * Если автор дал сцене собственное название (например, «Ночной побег»),
 * оно сохраняется.
 */
export function resolveConvertedChapterTitle(
  sceneTitle: string | null | undefined,
  chapters: readonly Pick<ChapterMeta, 'title'>[],
  insertIndex: number,
): string {
  const trimmed = (sceneTitle ?? '').trim();
  if (isDefaultDraftSceneTitle(trimmed)) {
    const clampedIndex = Math.max(0, Math.min(insertIndex, chapters.length));
    let priorRegularCount = 0;
    for (let i = 0; i < clampedIndex; i++) {
      if (parseChapterTitle(chapters[i].title).type === 'regular') {
        priorRegularCount += 1;
      }
    }
    const targetRank = priorRegularCount + 1;
    return formatChapterTitle('regular', targetRank);
  }
  return trimmed;
}

/**
 * Превращает черновик сцены в полноценную главу книги на выбранной позиции
 * (в начало, в конец или после выбранной главы) и удаляет исходный черновик.
 */
export async function convertDraftSceneToChapter(
  scene: DraftScene,
  chapters: readonly ChapterMeta[],
  placement: DraftConvertPlacement,
): Promise<{ chapter: Chapter; nextChapters: ChapterMeta[] }> {
  const insertIndex = resolveConvertPosition(chapters, placement);
  const id = newClientUuid();
  let nextChapters: ChapterMeta[] = [];

  const chapter = await moveScene(scene, (fresh) => {
    const { content, ...meta } = fresh;
    const words = countWords(content);
    const plan = buildChaptersAfterInsert(chapters, {
      ...meta, id, words, synopsis: '', status: 'draft', position: insertIndex,
      title: resolveConvertedChapterTitle(fresh.title, chapters, insertIndex),
    }, insertIndex);
    const renumbered = getChaptersNeedingRenumber(plan.nextChapters);
    const titles = new Map(renumbered.map((u) => [u.id, u.title]));
    nextChapters = plan.nextChapters.map((c) => ({ ...c, title: titles.get(c.id) ?? c.title }));
    return supabase.rpc('convert_draft_scene', {
      p_scene_id: fresh.id,
      p_scene_updated_at: fresh.updated_at,
      p_chapter_id: id,
      p_title: nextChapters[insertIndex].title,
      p_words: words,
      p_position: insertIndex,
      p_positions: plan.reorderUpdates,
      p_titles: withShownTitles(renumbered.filter((u) => u.id !== id), chapters),
    }).maybeSingle();
  });

  const { content: _c, ...created } = chapter;
  return { chapter, nextChapters: nextChapters.map((c) => (c.id === id ? created : c)) };
}

/**
 * Вставляет текст черновика сцены в существующую главу (в начало или в конец),
 * обновляет счётчик слов главы и удаляет черновик.
 */
export async function insertDraftSceneIntoChapter(
  scene: DraftScene,
  targetChapterId: string,
  position: DraftInsertPosition,
): Promise<Chapter> {
  const current = await getChapterContent(targetChapterId);
  const updated = await moveScene(scene, (fresh) => {
    const content = mergeSceneIntoChapterContent(current.content, fresh.content, position);
    return supabase.rpc('insert_draft_scene', {
      p_scene_id: fresh.id,
      p_scene_updated_at: fresh.updated_at,
      p_chapter_id: targetChapterId,
      // Записанное в главу за это время не затирается: сервер откажет, сцена останется.
      p_chapter_updated_at: current.updated_at!,
      p_content: content,
      p_words: countWords(content),
    }).maybeSingle();
  });
  announceChapterSaved(targetChapterId);
  return updated;
}
