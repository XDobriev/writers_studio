// Что вкладка знает о тексте одной главы или свободной сцены: что стоит в редакторе, что набрано
// здесь, что лежит на сервере. Без React, сети и устройства.
//
// Запись одна на оба вида текста: новая защита от потери текста пишется здесь один раз.
// Отправка у глав и сцен разная (chapterSync.ts), правила над записью — общие.
//
// Запись живёт всё время хука и меняется на месте: отправка держит ссылку на неё через await.

import { countWords } from './textCount';
import { todayLocalISODate } from './dates';
import type { WritingProgressOperation } from './books';
import { holdsUnseenText, newClientUuid, type OutboxItem, type TextAuthor } from './offlineStore';

// Редактор получил текст без его updated_at: такая база заведомо не совпадёт с сервером,
// и первое сохранение сравнит тексты вместо того, чтобы довериться чужой отметке времени.
export const UNKNOWN_BASE = '1970-01-01T00:00:00Z';

/** Цепочка правок редактора над одной главой или сценой: что в него подставили и что он записал. */
type Lineage = { writer: string; seen?: string; wrote?: string };

export interface TextState {
  /** Неотправленный текст набран в этой вкладке, а не взят из очереди. */
  typed: boolean;
  /** Что сейчас стоит в редакторе. */
  shown?: string;
  /** updated_at, от которого начата правка; undefined — отсчёта ещё нет. */
  base?: string | null;
  /**
   * Текст, который, по нашим сведениям, сейчас на сервере: загруженный при первой правке или
   * записанный последним. По нему chapterSync отличает чужой текст от сдвига updated_at.
   */
  known?: string;
  /** Текст последней отправки без подтверждения: он мог дойти до сервера. */
  sent?: string;
  lineage?: Lineage;
  progress?: ProgressDocument;
}

export type WordPatch = { content?: string; words?: number };
export type ProgressDocument = Pick<WritingProgressOperation, 'bookId' | 'docKind' | 'docId'> & {
  words: number | undefined;
  queued: Set<WritingProgressOperation>;
  sealed: WeakSet<WordPatch>;
};

export function createTextStates() {
  const states = new Map<string, TextState>();
  return {
    of(id: string): TextState {
      let text = states.get(id);
      if (!text) {
        text = { typed: false };
        states.set(id, text);
      }
      return text;
    },
    all: () => states.values(),
  };
}

export function lineageOf(text: TextState): Lineage {
  text.lineage ??= { writer: newClientUuid() };
  return text.lineage;
}

/** Редактор получил текст не из своего набора: дальше это новая цепочка правок. */
export function showText(text: TextState, content: string): void {
  text.shown = content;
  text.lineage = { writer: newClientUuid(), seen: content };
}

/** На сервере лежит `known` с отметкой `base`; undefined — что именно там лежит, неизвестно. */
export function setServerText(text: TextState, base: string, known: string | undefined): void {
  text.base = base;
  text.known = known;
  text.sent = undefined;
}

/** Текст пишут или удаляют мимо редактора: прежние сведения о сервере устарели. */
export function forgetServerText(text: TextState): void {
  text.base = undefined;
  text.known = undefined;
  text.sent = undefined;
  text.lineage = undefined;
  text.progress = undefined;
}

/** Запомнить сведения о сервере; возвращённая функция вернёт их после forgetServerText. */
export function holdServerText(text: TextState): () => void {
  const { base, known, sent, progress } = text;
  return () => {
    if (base !== undefined) text.base = base;
    if (known !== undefined) text.known = known;
    if (sent !== undefined) text.sent = sent;
    if (progress) text.progress = progress;
  };
}

type QueuedBase = { baseUpdatedAt: string | null; baseContent?: string | null };

/** Отсчёт из записи очереди: из неё взят текст. */
export function resumeFromQueue(text: TextState, item: QueuedBase): void {
  text.base = item.baseUpdatedAt;
  text.known = item.baseContent ?? undefined;
}

/**
 * Начало отправки (вызывать до первого await: набранное, пока идёт запрос, к патчу не относится).
 * `behind(written)` — уходит текст другой вкладки, а редактор здесь показывает прежний. «Своим» такой
 * текст не считается и точку отсчёта не двигает: иначе следующая буква перезапишет его без копии.
 */
export function startSend(text: TextState) {
  const { typed, shown, base, known } = text;
  const behind = (written: string | undefined) =>
    !typed && shown !== undefined && written !== undefined && shown !== written;
  return {
    behind,
    /** Сервер принял `written`. */
    confirm(written: string, updatedAt: string): void {
      if (!behind(written)) {
        setServerText(text, updatedAt, written);
        return;
      }
      if (base === undefined) {
        // У созданного без сети отсчёта ещё нет: с заведомо старым запись сверится с сервером.
        // Появившееся во время запроса не годится: в кэше уже может лежать сам отправленный текст.
        text.base = UNKNOWN_BASE;
        text.known = known ?? shown;
      }
      text.sent = undefined;
    },
  };
}

/**
 * Какая прежняя отправка своя. Из записи очереди — когда уходит ровно её текст (после перезагрузки
 * редактор его не «видел») или невиденного в записи нет. Иначе сервер с ней — конфликт.
 */
export function ownSentText(
  text: TextState, queued: OutboxItem | null, content: string | undefined, by: TextAuthor,
): string | null {
  if (text.sent !== undefined) return text.sent;
  if (queued?.kind !== 'chapter_update' && queued?.kind !== 'draft_update') return null;
  return queued.patch.content === content || !holdsUnseenText(queued, by) ? queued.sentContent ?? null : null;
}

/**
 * Запись очереди поверх ожидающей правки: набранное здесь новее, а не набранный здесь текст —
 * лишь копия записи на устройстве, и та свежее.
 */
export function mergeQueued<P extends WordPatch>(text: TextState, queued: P, waiting: P | undefined): P {
  const merged = { ...queued, ...waiting };
  if (!text.typed && queued.content !== undefined) {
    merged.content = queued.content;
    merged.words = queued.words;
  }
  return merged;
}

/**
 * Поднять правку из очереди на устройстве (она общая у вкладок): что отправить и от какого отсчёта.
 * Отсчёт записи берётся вместе с её текстом. Без текста в ней только название или статус, и её
 * отсчёт годится, лишь если относится к тексту, показанному здесь: иначе следующая буква молча
 * перезапишет то, чего этот редактор не видел.
 */
export function takeFromQueue<P extends WordPatch>(
  text: TextState, item: QueuedBase & { patch: P }, waiting: P | undefined,
): P {
  const fits = item.patch.content !== undefined
    ? !text.typed
    : !waiting && (text.shown === undefined || text.shown === item.baseContent);
  if (fits && item.baseUpdatedAt) resumeFromQueue(text, item);
  return mergeQueued(text, item.patch, waiting);
}

export function progressDocument(
  bookId: string, docKind: 'chapter' | 'draft', docId: string, words: number | undefined,
): ProgressDocument {
  return { bookId, docKind, docId, words, queued: new Set(), sealed: new WeakSet() };
}

// A patch can reach pagehide before or after its document save. Freeze its delta once,
// even if a newer patch for this document has already advanced the word count.
export function queueProgress(doc: ProgressDocument, patch: WordPatch, words?: number) {
  if (doc.sealed.has(patch) || (patch.words === undefined && patch.content === undefined)) return;
  const nextWords = words ?? patch.words ?? countWords(patch.content ?? '');
  if (doc.words !== undefined && nextWords !== doc.words) {
    doc.queued.add({
      bookId: doc.bookId, docKind: doc.docKind, docId: doc.docId,
      delta: nextWords - doc.words, date: todayLocalISODate(), operationId: crypto.randomUUID(),
    });
  }
  doc.words = nextWords;
  doc.sealed.add(patch);
}
