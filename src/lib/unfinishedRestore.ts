// Книга, которая ещё не готова: восстанавливается из архива или импортируется из файла.
// Описание: docs/features/book-archive.md. Пока работа идёт, у книги рабочее название; настоящее ставится последней записью. Удаляется
// только книга с рабочим названием: готовую или переименованную автором это не тронет.
import { idbStore } from './pendingStore';
import { ensureAuthReady, supabase, type Book } from './supabase';
import { isNavigatorOffline } from './useOnlineStatus';

const KEY = 'as-unfinished-restore';
/** Без Web Locks не узнать, идёт ли работа над книгой в другой вкладке: свежую запись не трогаем. */
const BUSY_MS = 60 * 60 * 1000;

interface Unfinished {
  id: string;
  userId: string;
  title: string;
  startedAt: number;
  failed?: boolean;
}

/** Недоделанная книга могла остаться на полке. Текст показывать как есть: общее «Нет соединения» об этом промолчит. */
export class LeftoverBookError extends Error {}

const KINDS = {
  restore: { prefix: 'Не восстановлена до конца', name: 'Восстановление', partial: 'не всё из архива', safe: 'Архив цел, восстановление можно повторить.' },
  import: { prefix: 'Импорт не завершён', name: 'Импорт', partial: 'не вся рукопись', safe: 'Файл с рукописью цел, импорт можно повторить.' },
};
export type UnfinishedKind = keyof typeof KINDS;

export const workingTitle = (kind: UnfinishedKind, title: string): string => `${KINDS[kind].prefix}: ${title}`;

// Отметки лежат в IndexedDB, по записи на книгу. Chrome сбрасывает localStorage на диск с задержкой до
// минуты: если процесс убит (сбой, выключение), отметка пропадала, а книга оставалась на полке.
const store = idbStore('avtorstudio-unfinished', 'books');
/** База, которая не открывается и не отказывает, не должна держать импорт. */
const STORE_TIMEOUT_MS = 3000;
const marks: typeof store = (mode, action) => Promise.race([
  store(mode, action),
  new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('IndexedDB не отвечает')), STORE_TIMEOUT_MS); }),
]);

/** Запасное место, когда IndexedDB нет, и отметки прежних версий приложения. */
function readLocal(): Unfinished[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list as Unfinished[] : [];
  } catch {
    return [];
  }
}

function writeLocal(list: Unfinished[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch { /* приватный режим: остаётся понятное название книги на полке */ }
}

const forgetLocal = (id: string) => writeLocal(readLocal().filter((it) => it.id !== id));

async function readAll(): Promise<Unfinished[]> {
  const stored = await marks('readonly', (s) => s.getAll() as IDBRequest<Unfinished[]>).catch(() => []);
  return [...stored, ...readLocal().filter((it) => !stored.some((s) => s.id === it.id))];
}

async function remember(entry: Unfinished): Promise<void> {
  try {
    await marks('readwrite', (s) => s.put(entry, entry.id));
    forgetLocal(entry.id);
  } catch {
    writeLocal([...readLocal().filter((it) => it.id !== entry.id), entry]);
  }
}

async function forget(id: string): Promise<void> {
  await marks('readwrite', (s) => s.delete(id)).catch(() => undefined);
  forgetLocal(id);
}

const lockName = (id: string) => `as-restore-${id}`;

/** Книгу с рабочим названием открыли на другом устройстве и уже пишут в ней: такую удалять нельзя. */
async function authorWroteIn(id: string): Promise<boolean> {
  const { data, error } = await supabase.from('writing_daily_progress').select('book_id').eq('book_id', id).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** Удаляет недоделанную книгу. Возвращает ту, что осталась: она готова (ответ потерялся) или переименована автором. */
async function discard({ id, title }: Unfinished): Promise<Book | null> {
  const { error } = await supabase.from('books').delete().eq('id', id).eq('title', title);
  if (error) throw error;
  const left = await supabase.from('books').select('*').eq('id', id).maybeSingle();
  if (left.error) throw left.error;
  await forget(id);
  return left.data as Book | null;
}

/**
 * Выполняет `work`, помня книгу до её готовности: закрытую вкладку и обрыв сети подберёт `cleanUnfinishedBooks`.
 * `work` создаёт книгу с этим `id` и рабочим названием, а последней записью ставит настоящее — `title`.
 */
export async function runUntilReady(
  { kind, id, userId, title }: { kind: UnfinishedKind; id: string; userId: string; title: string }, work: () => Promise<Book>,
): Promise<Book> {
  const entry: Unfinished = { id, userId, title: workingTitle(kind, title), startedAt: Date.now() };
  const { name, partial, safe } = KINDS[kind];
  const run = async () => {
    // Под замком: иначе полка в другой вкладке успела бы стереть отметку до создания книги.
    await remember(entry);
    try {
      const book = await work();
      await forget(id);
      return book;
    } catch (e) {
      let left: Book | null;
      try {
        left = await discard(entry);
      } catch {
        await remember({ ...entry, failed: true });
        throw new LeftoverBookError(`Связь с сервером прервалась. На полке могла остаться книга «${entry.title}»: студия уберёт её, когда вы снова откроете полку с интернетом. ${safe}`, { cause: e });
      }
      if (!left) throw e;
      if (left.title === title) return left;
      throw new LeftoverBookError(`${name} не удалось закончить, а книгу за это время переименовали: «${left.title}» осталась на полке, но в ней ${partial}. ${safe}`, { cause: e });
    }
  };
  return navigator.locks ? navigator.locks.request(lockName(id), run) : run();
}

/** Убирает недоделанные книги прошлых попыток. `true` — полку надо перечитать. */
export async function cleanUnfinishedBooks(userId: string): Promise<boolean> {
  const mine = (await readAll()).filter((it) => it.userId === userId);
  if (!mine.length || isNavigatorOffline()) return false;
  await ensureAuthReady();
  let changed = false;
  for (const entry of mine) {
    const clean = async () => {
      if (await authorWroteIn(entry.id)) {
        await forget(entry.id);
        return;
      }
      await discard(entry);
      changed = true;
    };
    try {
      if (navigator.locks) await navigator.locks.request(lockName(entry.id), { ifAvailable: true }, async (lock) => { if (lock) await clean(); });
      else if (entry.failed || Date.now() - entry.startedAt > BUSY_MS) await clean();
    } catch { /* сети нет: попробуем при следующем заходе */ }
  }
  return changed;
}
