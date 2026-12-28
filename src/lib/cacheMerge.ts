// Слияние ответа сервера с оптимистичным кэшем без «эха».
// Пока запрос летел, пользователь мог допечатать поле — тогда в кэше уже новее,
// чем в ответе, и ответ это поле не трогает. Поля, которые ушли и с тех пор
// не менялись, берутся с сервера (нормализация на стороне БД, updated_at).

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function mergeConfirmed<T extends object>(current: T, server: T, sent: Partial<T>): T {
  const merged = { ...current };
  for (const key of Object.keys(sent) as (keyof T)[]) {
    if (same(current[key], sent[key])) merged[key] = server[key];
  }
  if ('updated_at' in server) {
    (merged as Record<string, unknown>).updated_at = (server as Record<string, unknown>).updated_at;
  }
  return merged;
}

export function mergeConfirmedInList<T extends { id: string }>(list: T[] | undefined, server: T, sent: Partial<T>): T[] | undefined {
  return list?.map((item) => (item.id === server.id ? mergeConfirmed(item, server, sent) : item));
}

/**
 * Список прочитан с сервера, а за время запроса здесь правили: ответ снят до правки и затёр бы
 * набранное. Изменённые поля остаются здешними, удалённые строки не возвращаются.
 * `waiting` — правки строки, сделанные ещё до запроса и не отправленные.
 */
export function keepLocalEdits<T extends { id: string }>(
  before: readonly T[] | undefined,
  now: readonly T[] | undefined,
  server: T[],
  waiting?: (id: string) => object | undefined,
): T[] {
  if (!before || !now) return server;
  const was = new Map(before.map((row) => [row.id, row]));
  const here = new Map(now.map((row) => [row.id, row]));
  return server.filter((row) => here.has(row.id) || !was.has(row.id)).map((row) => {
    const old = was.get(row.id);
    const local = here.get(row.id);
    if (!old || !local) return row;
    const unsent = waiting?.(row.id) as Partial<T> | undefined;
    const kept = (Object.keys(row) as (keyof T)[]).filter((key) => key in local
      && (!same(old[key], local[key]) || (unsent !== undefined && key in unsent && same(unsent[key], local[key]))));
    if (kept.length === 0) return row;
    const merged = { ...row };
    for (const key of kept) merged[key] = local[key];
    // Отсчёт остаётся от здешнего текста: со свежим чужая правка затёрлась бы без копии.
    if ('updated_at' in local) (merged as Record<string, unknown>).updated_at = (local as Record<string, unknown>).updated_at;
    return merged;
  });
}

/** Прочитать список, сохранив правки, сделанные за время запроса; `read` — что сейчас в кэше. */
export async function readKeepingEdits<T extends { id: string }>(
  read: () => readonly T[] | undefined,
  load: () => Promise<T[]>,
): Promise<T[]> {
  const before = read();
  const server = await load();
  return keepLocalEdits(before, read(), server);
}
