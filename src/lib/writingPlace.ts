// Где автор остановился в книге (F-32): место курсора — слова вокруг него, а не номер знака,
// потому что текст могли изменить в другой вкладке, на другом устройстве или заменой по книге.
// Живёт в localStorage этого устройства. Слова рукописи стирает offlineStore: выход из аккаунта и удаление книги.
// Без импорта offlineStore: он сам импортирует этот файл.

import type { Node } from '@tiptap/pm/model';

const PREFIX = 'as-place:';
/** Сколько знаков с каждой стороны запоминать. */
const AROUND = 60;
/** Короче этого кусок совпал бы где попало. */
const MIN_PART = 12;
const PART = 24;

export interface WritingPlace {
  before: string;
  after: string;
  /** Знаков от начала текста: из одинаковых фраз выбирается ближайшая. */
  offset: number;
}

/** `key` — ключ редактора: id главы, у свободной сцены с приставкой (`editorKeyOf`). */
type PlaceIn = WritingPlace & { key: string };

export interface BookWriting {
  /** Где курсор стоял последним. */
  last: PlaceIn;
  /**
   * Глава, где последний раз набирали текст, и сколько слов было в главах книги, когда их в последний раз
   * видело или меняло это устройство. `at` — время сервера, когда набранное записалось.
   */
  typed?: PlaceIn & { words: Record<string, number>; at?: string };
}

/** Текст блоками: позиция внутри блока совпадает с номером знака, картинки и переносы занимают по одному. */
function readText(doc: Node) {
  const blocks: { start: number; pos: number; length: number }[] = [];
  const parts: string[] = [];
  let start = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const part = node.textBetween(0, node.content.size, undefined, '\n').replace(/\u00A0/g, ' ');
    blocks.push({ start, pos: pos + 1, length: part.length });
    parts.push(part);
    start += part.length + 1;
    return false;
  });
  return { text: parts.join('\n'), blocks };
}

export function capturePlace(doc: Node, pos: number): WritingPlace | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  const { text, blocks } = readText(doc);
  const block = blocks.find((b) => b.pos === $pos.start());
  if (!block || !text.trim()) return null;
  const offset = block.start + $pos.parentOffset;
  return { before: text.slice(Math.max(0, offset - AROUND), offset), after: text.slice(offset, offset + AROUND), offset };
}

/** Позиция курсора в этом тексте; `null` — слов вокруг места в нём больше нет. */
export function findPlace(doc: Node, { before, after, offset }: WritingPlace): number | null {
  const { text, blocks } = readText(doc);

  const nearest = (left: string, right: string): number | null => {
    const phrase = left + right;
    let best: number | null = null;
    for (let i = text.indexOf(phrase); i >= 0; i = text.indexOf(phrase, i + 1)) {
      const at = i + left.length;
      if (best === null || Math.abs(at - offset) < Math.abs(best - offset)) best = at;
    }
    return best;
  };

  // Пробел в конце абзаца при сохранении пропадает: последнее набранное слово ищем и без него.
  const typed = before.replace(/ +$/, '');
  const whole = [[before, after], [typed, after]];
  const parts = [[typed, ''], ['', after], [typed.slice(-PART), ''], ['', after.slice(0, PART)]]
    .filter(([l, r]) => (l + r).trim().length >= MIN_PART);
  for (const [l, r] of [...whole, ...parts]) {
    if (!(l + r).trim()) continue;
    const at = nearest(l, r);
    if (at === null) continue;
    const block = blocks.find((b) => at >= b.start && at <= b.start + b.length);
    if (block) return block.pos + at - block.start;
  }
  return null;
}

const isPlace = (v: Partial<PlaceIn> | undefined): v is PlaceIn =>
  typeof v?.key === 'string' && typeof v.before === 'string' && typeof v.after === 'string' && typeof v.offset === 'number';

export function readWriting(bookId: string): BookWriting | null {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFIX + bookId) ?? 'null') as Partial<BookWriting> | null;
    if (!isPlace(stored?.last)) return null;
    const { last, typed } = stored;
    return isPlace(typed) && typed.words ? { last, typed } : { last };
  } catch {
    return null;
  }
}

function write(bookId: string, writing: BookWriting): void {
  // Квота или приватный режим: книга откроется с начала главы, как раньше.
  try { localStorage.setItem(PREFIX + bookId, JSON.stringify(writing)); } catch { /* noop */ }
}

export function rememberCursor(bookId: string, key: string, place: WritingPlace): void {
  write(bookId, { ...readWriting(bookId), last: { ...place, key } });
}

export function rememberTyping(bookId: string, key: string, place: WritingPlace, words: Record<string, number>): void {
  const here = { ...place, key };
  const before = readWriting(bookId)?.typed;
  const at = before?.key === key ? before.at : undefined; // запись могла дойти раньше, чем запомнилось место
  write(bookId, { last: here, typed: { ...here, words, at } });
}

/**
 * Текст главы записан с этого устройства: набор, замена по книге, возврат версии. Новое число слов — не работа
 * с другого устройства, и «Продолжить писать» за ним не уходит.
 */
export function rememberOwnWrite(bookId: string, id: string, words: number, updatedAt: string): void {
  const writing = readWriting(bookId);
  if (!writing?.typed) return;
  const { typed } = writing;
  write(bookId, {
    ...writing,
    typed: { ...typed, words: { ...typed.words, [id]: words }, ...(typed.key === id ? { at: updatedAt } : {}) },
  });
}

/** Место в этой главе: где курсор стоял последним, иначе где в ней последний раз набирали. */
export function placeFor(bookId: string, key: string): WritingPlace | null {
  const writing = readWriting(bookId);
  const found = [writing?.last, writing?.typed].find((p) => p?.key === key);
  return found ? { before: found.before, after: found.after, offset: found.offset } : null;
}

export function forgetWritingPlace(bookId: string): void {
  try { localStorage.removeItem(PREFIX + bookId); } catch { /* noop */ }
}

export function forgetAllWritingPlaces(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch { /* noop */ }
}
