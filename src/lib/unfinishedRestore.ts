// Книга, которая восстанавливается из архива и ещё не готова. Описание: docs/features/book-archive.md.
// Пока восстановление идёт, у книги рабочее название; настоящее ставится последней записью. Удаляется
// только книга с рабочим названием: готовую или переименованную автором это не тронет.
import { ensureAuthReady, supabase, type Book } from './supabase';
import { isNavigatorOffline } from './useOnlineStatus';

const KEY = 'as-unfinished-restore';
/** Без Web Locks не узнать, идёт ли восстановление в другой вкладке: свежую запись не трогаем. */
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

export const workingTitle = (title: string): string => `Не восстановлена до конца: ${title}`;

function read(): Unfinished[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list as Unfinished[] : [];
  } catch {
    return [];
  }
}

function write(list: Unfinished[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch { /* приватный режим: остаётся понятное название книги на полке */ }
}

const forget = (id: string) => write(read().filter((it) => it.id !== id));
const lockName = (id: string) => `as-restore-${id}`;

/** Удаляет недоделанную книгу. Возвращает ту, что осталась: она готова (ответ потерялся) или переименована автором. */
async function discard({ id, title }: Unfinished): Promise<Book | null> {
  const { error } = await supabase.from('books').delete().eq('id', id).eq('title', title);
  if (error) throw error;
  const left = await supabase.from('books').select('*').eq('id', id).maybeSingle();
  if (left.error) throw left.error;
  forget(id);
  return left.data as Book | null;
}

/**
 * Выполняет `work`, помня книгу до её готовности: закрытую вкладку и обрыв сети подберёт `cleanUnfinishedRestores`.
 * `work` создаёт книгу с этим `id` и рабочим названием, а последней записью ставит настоящее — `title`.
 */
export async function runRestore(
  { id, userId, title }: { id: string; userId: string; title: string }, work: () => Promise<Book>,
): Promise<Book> {
  const entry: Unfinished = { id, userId, title: workingTitle(title), startedAt: Date.now() };
  const run = async () => {
    // Под замком: иначе полка в другой вкладке успела бы стереть отметку до создания книги.
    write([...read(), entry]);
    try {
      const book = await work();
      forget(id);
      return book;
    } catch (e) {
      let left: Book | null;
      try {
        left = await discard(entry);
      } catch {
        write(read().map((it) => (it.id === id ? { ...it, failed: true } : it)));
        throw new LeftoverBookError(`Связь с сервером прервалась. На полке могла остаться книга «${entry.title}»: студия уберёт её, когда вы снова откроете полку с интернетом. Архив цел, восстановление можно повторить.`, { cause: e });
      }
      if (!left) throw e;
      if (left.title === title) return left;
      throw new LeftoverBookError(`Восстановление прервалось, а книгу за это время переименовали: «${left.title}» осталась на полке, но в ней не всё из архива. Архив цел, восстановление можно повторить.`, { cause: e });
    }
  };
  return navigator.locks ? navigator.locks.request(lockName(id), run) : run();
}

/** Убирает недоделанные книги прошлых попыток. `true` — полку надо перечитать. */
export async function cleanUnfinishedRestores(userId: string): Promise<boolean> {
  const mine = read().filter((it) => it.userId === userId);
  if (!mine.length || isNavigatorOffline()) return false;
  await ensureAuthReady();
  let changed = false;
  for (const entry of mine) {
    const clean = async () => {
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
